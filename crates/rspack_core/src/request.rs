use crate::ModuleRuleEnforce;

/// Configured loaders enabled by an inline request's prefix.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum RuleLoaders {
  All,
  PreAndPost,
  PostOnly,
  None,
}

impl RuleLoaders {
  pub(crate) fn split_prefix(request: &str) -> (Self, &str) {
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
