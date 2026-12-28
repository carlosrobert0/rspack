use std::{
  borrow::Cow,
  fmt,
  ops::Range,
  sync::{Arc, LazyLock},
};

use cow_utils::CowUtils;
use memchr::{memchr, memmem, memrchr};
use rspack_intern::Atom;
use rspack_loader_runner::{BUILTIN_LOADER_PREFIX, ResourceData, Scheme, get_scheme};
use rspack_paths::{Utf8Path, Utf8PathExt};
use rspack_util::identifier::{
  split_at_query_mark, split_request_resource, strip_zero_width_space_for_fragment,
};

use crate::{Context, ModuleRuleEnforce, ModuleType};

/// The unresolved part before a query or fragment. A leading slash can be
/// relative to resolve.roots, so the resolver decides how to interpret it.
#[derive(Debug)]
pub enum ModuleSpecifier<'a> {
  Empty,
  Relative(&'a Utf8Path),
  Absolute(&'a Utf8Path),
  RootRelative(&'a Utf8Path),
  PackageInternal(&'a str),
  Bare(&'a str),
  Builtin(&'a str),
  Uri(Scheme),
}

impl<'a> ModuleSpecifier<'a> {
  fn parse(input: &'a str) -> Self {
    match input.as_bytes() {
      [] => Self::Empty,
      [b'.'] | [b'.', b'.'] | [b'.', b'/' | b'\\', ..] | [b'.', b'.', b'/' | b'\\', ..] => {
        Self::Relative(Utf8Path::new(input))
      }
      [b'#', ..] => Self::PackageInternal(input),
      _ if Utf8Path::new(input).is_absolute() => Self::Absolute(Utf8Path::new(input)),
      _ => Self::Bare(input),
    }
  }
}

/// A resource before resolution. The original spelling is passed to the
/// resolver because it can interpret a fragment as part of the filename.
#[derive(Debug)]
pub struct ResourceRequest<'a> {
  raw: &'a str,
  pub specifier: ModuleSpecifier<'a>,
  pub query: Option<&'a str>,
  pub fragment: Option<&'a str>,
}

impl<'a> ResourceRequest<'a> {
  fn parse(raw: &'a str, scheme: Scheme) -> Self {
    if !scheme.is_none() {
      // Scheme plugins own the entire URI, including literal delimiters.
      return Self {
        raw,
        specifier: ModuleSpecifier::Uri(scheme),
        query: None,
        fragment: None,
      };
    }
    let (path, query, fragment) = split_request_resource(raw);
    Self {
      raw,
      specifier: if path.starts_with('/') {
        ModuleSpecifier::RootRelative(Utf8Path::new(path))
      } else {
        ModuleSpecifier::parse(path)
      },
      query,
      fragment,
    }
  }

  pub fn as_str(&self) -> &'a str {
    self.raw
  }
}

/// Loader queries include their leading '?' or '??'. A '#' in the options
/// does not introduce a fragment.
#[derive(Debug)]
pub struct InlineLoader<'a> {
  raw: &'a str,
  pub specifier: ModuleSpecifier<'a>,
  pub query: Option<&'a str>,
}

impl<'a> InlineLoader<'a> {
  pub(crate) fn parse(raw: &'a str) -> Self {
    let (specifier, query) = split_at_query_mark(raw);
    Self {
      raw,
      specifier: if specifier.starts_with(BUILTIN_LOADER_PREFIX) {
        ModuleSpecifier::Builtin(specifier)
      } else {
        ModuleSpecifier::parse(specifier)
      },
      query,
    }
  }

  pub fn as_str(&self) -> &'a str {
    self.raw
  }

  pub(crate) fn ident(&self) -> Option<Cow<'a, str>> {
    let ident = strip_zero_width_space_for_fragment(self.query?.strip_prefix("??")?);
    (!ident.is_empty()).then_some(ident)
  }
}

/// An unresolved request. Keep one copy of the spelling shared by the factory
/// and the module. The common case needs no allocation for loader syntax.
#[derive(Debug, Clone)]
pub struct Request {
  raw: Atom,
  inline: Option<Arc<InlineRequest>>,
}

/// Byte offsets into the original request keep repeated separators intact.
#[derive(Debug)]
struct InlineRequest {
  match_resource_end: Option<usize>,
  rule_loaders: RuleLoaders,
  loaders: Range<usize>,
}

impl InlineRequest {
  fn parse(raw: &str) -> Option<Self> {
    let first = memchr(b'!', raw.as_bytes())?;
    if !get_scheme(raw).is_none() {
      return None;
    }
    let (match_resource_end, rest) = match raw[first..].strip_prefix("!=!") {
      Some(rest) if first != 0 => (Some(first), rest),
      _ => (None, raw),
    };
    // A scheme plugin owns the whole URI after a match resource.
    let (rule_loaders, chain, resource) =
      if match_resource_end.is_some() && !get_scheme(rest).is_none() {
        (RuleLoaders::All, "", rest)
      } else {
        let (rule_loaders, rest) = RuleLoaders::split_prefix(rest);
        let (chain, resource) = split_loader_request(rest);
        (rule_loaders, chain, resource)
      };
    let end = raw.len() - resource.len();
    Some(Self {
      match_resource_end,
      rule_loaders,
      loaders: end - chain.len()..end,
    })
  }
}

impl Request {
  pub fn parse(raw: &str) -> Self {
    Self {
      raw: raw.into(),
      inline: InlineRequest::parse(raw).map(Arc::new),
    }
  }

  pub fn as_str(&self) -> &str {
    self.raw.as_str()
  }

  pub fn parts(&self, context_scheme: &Scheme) -> RequestParts<'_> {
    let raw = self.as_str();
    let match_end = self
      .inline
      .as_ref()
      .and_then(|inline| inline.match_resource_end);
    let match_resource = match_end.map(|end| ResourceRequest::parse(&raw[..end], Scheme::None));
    // Requests inside a scheme bypass inline loaders, even if they contain '!'.
    let (rule_loaders, loaders, resource) = match &self.inline {
      Some(inline) if context_scheme.is_none() => (
        inline.rule_loaders,
        &raw[inline.loaders.clone()],
        &raw[inline.loaders.end..],
      ),
      _ => (
        RuleLoaders::All,
        "",
        &raw[match_end.map_or(0, |end| end + "!=!".len())..],
      ),
    };
    RequestParts {
      match_resource,
      rule_loaders,
      loaders,
      resource: ResourceRequest::parse(resource, get_scheme(resource)),
    }
  }
}

impl fmt::Display for Request {
  fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
    f.write_str(self.as_str())
  }
}

/// A borrowed view using the context in effect after the factory hooks.
#[derive(Debug)]
pub struct RequestParts<'a> {
  pub match_resource: Option<ResourceRequest<'a>>,
  pub rule_loaders: RuleLoaders,
  loaders: &'a str,
  pub resource: ResourceRequest<'a>,
}

impl<'a> RequestParts<'a> {
  pub fn inline_loaders(&self) -> impl Iterator<Item = InlineLoader<'a>> + 'a {
    InlineLoaders(self.loaders)
  }

  pub(crate) fn is_empty(&self) -> bool {
    self.loaders.is_empty() && self.resource.raw.is_empty()
  }

  pub(crate) fn match_resource_data(
    &self,
    context: &Context,
  ) -> (Option<ResourceData>, Option<ModuleType>) {
    let Some(resource) = &self.match_resource else {
      return (None, None);
    };
    let mut value = if resource.raw.starts_with("./") || resource.raw.starts_with("../") {
      context
        .as_path()
        .join(resource.raw)
        .absolutize()
        .into_owned()
        .into_string()
    } else {
      resource.raw.to_owned()
    };
    let module_type = if let Some((path, ty)) = match_ext(&value) {
      let ty = ModuleType::from(ty);
      value.truncate(path.len());
      Some(ty)
    } else {
      None
    };
    (Some(ResourceData::parse_match_resource(value)), module_type)
  }
}

/// Include the final '!' so an empty loader is distinct from no loaders.
fn split_loader_request(input: &str) -> (&str, &str) {
  match memrchr(b'!', input.as_bytes()) {
    Some(last) => input.split_at(last + 1),
    None => ("", input),
  }
}

struct InlineLoaders<'a>(&'a str);

impl<'a> Iterator for InlineLoaders<'a> {
  type Item = InlineLoader<'a>;

  fn next(&mut self) -> Option<Self::Item> {
    let (loader, rest) = self.0.split_once('!')?;
    self.0 = rest.trim_start_matches('!');
    Some(InlineLoader::parse(loader))
  }
}

/// Configured loaders enabled by an inline request's prefix.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RuleLoaders {
  All,
  PreAndPost,
  PostOnly,
  None,
}

impl RuleLoaders {
  fn split_prefix(request: &str) -> (Self, &str) {
    let (loaders, rest) = if let Some(rest) = request.strip_prefix("-!") {
      (Self::PostOnly, rest)
    } else if let Some(rest) = request.strip_prefix("!!") {
      (Self::None, rest)
    } else if let Some(rest) = request.strip_prefix('!') {
      (Self::PreAndPost, rest)
    } else {
      return (Self::All, request);
    };
    // Preserve how the factory splits a request consisting only of a prefix.
    (loaders, if rest.is_empty() { request } else { rest })
  }

  pub(crate) fn includes(self, enforce: &ModuleRuleEnforce) -> bool {
    match enforce {
      ModuleRuleEnforce::Pre => matches!(self, Self::All | Self::PreAndPost),
      ModuleRuleEnforce::Normal => self == Self::All,
      ModuleRuleEnforce::Post => self != Self::None,
    }
  }
}

/// Context requests retain every leading '!' and use a different rule for
/// repeated separators between loaders.
pub(crate) struct ContextRequest<'a> {
  pub prefix: &'a str,
  loaders: Cow<'a, str>,
  pub resource: ResourceRequest<'a>,
}

impl<'a> ContextRequest<'a> {
  pub fn parse(raw: &'a str) -> Self {
    let (chain, resource) = split_loader_request(raw);
    let loaders = chain.trim_start_matches('!');
    let prefix = &chain[..chain.len() - loaders.len()];
    Self {
      prefix,
      loaders: loaders.trim_end_matches('!').cow_replace("!!", "!"),
      resource: ResourceRequest::parse(resource, get_scheme(resource)),
    }
  }

  pub fn inline_loaders(&self) -> impl Iterator<Item = InlineLoader<'_>> {
    self.loaders.split_terminator('!').map(InlineLoader::parse)
  }
}

fn match_ext(input: &str) -> Option<(&str, &str)> {
  static MARKERS: LazyLock<[memmem::Finder<'static>; 2]> = LazyLock::new(|| {
    [
      memmem::Finder::new(b".rspack["),
      memmem::Finder::new(b".webpack["),
    ]
  });

  let input = input.strip_suffix(']')?;
  let bytes = input.as_bytes();
  // A suffix can only start after the previous closing bracket.
  let suffix_start = memrchr(b']', bytes).map_or(0, |index| index + 1);
  for marker in MARKERS.iter() {
    if let Some(start) = marker.find(&bytes[suffix_start..]) {
      let start = suffix_start + start;
      let module_type = &input[start + marker.needle().len()..];
      if !module_type.is_empty() {
        return Some((&input[..start], module_type));
      }
    }
  }
  None
}

#[cfg(test)]
mod tests {
  use super::*;

  fn split(input: &str) -> (Vec<&str>, &str) {
    let (chain, resource) = split_loader_request(input);
    (
      InlineLoaders(chain).map(|loader| loader.as_str()).collect(),
      resource,
    )
  }

  #[test]
  fn test_split_loader_request() {
    assert_eq!(split("./index.js"), (vec![], "./index.js"));
    assert_eq!(split("a!b"), (vec!["a"], "b"));
    assert_eq!(split("a!!b"), (vec!["a"], "b"));
    assert_eq!(split("!!a!!a!!"), (vec!["", "a", "a"], ""));
  }

  #[test]
  fn test_match_ext() {
    assert!(match_ext("foo.webpack[type/javascript]").is_some());
    let cap = match_ext("foo.webpack[type/javascript]").unwrap();

    assert_eq!(cap, ("foo", "type/javascript"));

    assert_eq!(
      match_ext("foo.css.webpack[javascript/auto]"),
      Some(("foo.css", "javascript/auto"))
    );

    // Test .rspack support
    assert!(match_ext("foo.rspack[type/javascript]").is_some());
    let cap = match_ext("foo.rspack[type/javascript]").unwrap();

    assert_eq!(cap, ("foo", "type/javascript"));

    assert_eq!(
      match_ext("foo.css.rspack[javascript/auto]"),
      Some(("foo.css", "javascript/auto"))
    );
  }
}
