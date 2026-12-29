use std::ops::{Deref, DerefMut};

use rayon::prelude::{FromParallelIterator, IntoParallelIterator, ParallelIterator};
use rspack_collections::IdentifierMap;
use rspack_intern::Atom;
use rustc_hash::FxHashMap;

use crate::{
  ArtifactExt, DependencyId, ExportInfo, ModuleIdentifier, SideEffectsPreserveScope,
  incremental::{Incremental, IncrementalPasses},
};

#[derive(Debug, Clone)]
pub struct SideEffectsDoOptimize {
  pub ids: Vec<Atom>,
  pub target_module: ModuleIdentifier,
  pub need_move_target: Option<SideEffectsDoOptimizeMoveTarget>,
}

#[derive(Debug, Clone)]
pub struct SideEffectsDoOptimizeMoveTarget {
  pub export_info: ExportInfo,
  pub target_export: Option<Vec<Atom>>,
}

#[derive(Debug, Default)]
pub struct SideEffectsOptimizeArtifact {
  optimize_map: FxHashMap<DependencyId, SideEffectsDoOptimize>,
  previous_preserved_modules: IdentifierMap<SideEffectsPreserveScope>,
}

impl SideEffectsOptimizeArtifact {
  pub fn take_previous_preserved_modules(&mut self) -> IdentifierMap<SideEffectsPreserveScope> {
    std::mem::take(&mut self.previous_preserved_modules)
  }

  pub fn set_previous_preserved_modules(
    &mut self,
    preserved_modules: IdentifierMap<SideEffectsPreserveScope>,
  ) {
    self.previous_preserved_modules = preserved_modules;
  }
}

impl Deref for SideEffectsOptimizeArtifact {
  type Target = FxHashMap<DependencyId, SideEffectsDoOptimize>;

  fn deref(&self) -> &Self::Target {
    &self.optimize_map
  }
}

impl DerefMut for SideEffectsOptimizeArtifact {
  fn deref_mut(&mut self) -> &mut Self::Target {
    &mut self.optimize_map
  }
}

impl From<FxHashMap<DependencyId, SideEffectsDoOptimize>> for SideEffectsOptimizeArtifact {
  fn from(value: FxHashMap<DependencyId, SideEffectsDoOptimize>) -> Self {
    Self {
      optimize_map: value,
      previous_preserved_modules: Default::default(),
    }
  }
}

impl From<SideEffectsOptimizeArtifact> for FxHashMap<DependencyId, SideEffectsDoOptimize> {
  fn from(value: SideEffectsOptimizeArtifact) -> Self {
    value.optimize_map
  }
}

impl FromIterator<<FxHashMap<DependencyId, SideEffectsDoOptimize> as IntoIterator>::Item>
  for SideEffectsOptimizeArtifact
{
  fn from_iter<
    T: IntoIterator<Item = <FxHashMap<DependencyId, SideEffectsDoOptimize> as IntoIterator>::Item>,
  >(
    iter: T,
  ) -> Self {
    Self {
      optimize_map: FxHashMap::from_iter(iter),
      previous_preserved_modules: Default::default(),
    }
  }
}

impl IntoIterator for SideEffectsOptimizeArtifact {
  type Item = <FxHashMap<DependencyId, SideEffectsDoOptimize> as IntoIterator>::Item;
  type IntoIter = <FxHashMap<DependencyId, SideEffectsDoOptimize> as IntoIterator>::IntoIter;

  fn into_iter(self) -> Self::IntoIter {
    self.optimize_map.into_iter()
  }
}

impl FromParallelIterator<(DependencyId, SideEffectsDoOptimize)> for SideEffectsOptimizeArtifact {
  fn from_par_iter<I>(par_iter: I) -> Self
  where
    I: IntoParallelIterator<Item = (DependencyId, SideEffectsDoOptimize)>,
  {
    Self {
      optimize_map: par_iter.into_par_iter().collect(),
      previous_preserved_modules: Default::default(),
    }
  }
}

impl ArtifactExt for SideEffectsOptimizeArtifact {
  const PASS: IncrementalPasses = IncrementalPasses::OPTIMIZE_DEPENDENCIES;

  fn should_recover(incremental: &Incremental) -> bool {
    incremental.mutations_readable(IncrementalPasses::OPTIMIZE_DEPENDENCIES)
      || incremental.mutations_readable(IncrementalPasses::BUILD_CHUNK_GRAPH)
      || incremental.mutations_readable(IncrementalPasses::MODULES_HASHES)
  }

  fn recover(incremental: &Incremental, new: &mut Self, old: &mut Self) {
    if incremental.mutations_readable(IncrementalPasses::OPTIMIZE_DEPENDENCIES) {
      std::mem::swap(new, old);
    } else if incremental.mutations_readable(IncrementalPasses::BUILD_CHUNK_GRAPH)
      || incremental.mutations_readable(IncrementalPasses::MODULES_HASHES)
    {
      std::mem::swap(
        &mut new.previous_preserved_modules,
        &mut old.previous_preserved_modules,
      );
    }
  }
}
