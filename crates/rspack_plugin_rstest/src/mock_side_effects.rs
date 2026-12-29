use std::{collections::VecDeque, sync::Arc};

use rspack_collections::{IdentifierMap, IdentifierSet};
use rspack_core::{
  Compilation, Dependency, DependencyType, ModuleGraph, ModuleIdentifier, SideEffectsPreserveScope,
  build_module_graph::BuildModuleGraphArtifact, module_declared_side_effect_free,
};
use rustc_hash::{FxHashMap, FxHashSet};

use crate::dependency::MockModuleIdDependency;

fn is_non_executing_weak_dep(dep: &dyn Dependency) -> bool {
  matches!(
    dep.dependency_type(),
    DependencyType::RequireResolve
      | DependencyType::IsIncluded
      | DependencyType::ModuleHotAccept
      | DependencyType::ModuleHotDecline
      | DependencyType::ImportMetaHotAccept
      | DependencyType::ImportMetaHotDecline
  )
}

fn collect_entry_roots<'a>(
  module_graph: &ModuleGraph,
  deps: impl Iterator<Item = &'a rspack_core::DependencyId>,
  out: &mut Vec<ModuleIdentifier>,
) {
  for dep_id in deps {
    if let Some(module_id) = module_graph.module_identifier_by_dependency_id(dep_id) {
      out.push(*module_id);
    }
  }
}

pub(crate) fn preserve_mock_side_effects(
  compilation: &Compilation,
  build_module_graph_artifact: &mut BuildModuleGraphArtifact,
  global_entries: Option<&FxHashSet<String>>,
) {
  if !compilation.options.optimization.side_effects.is_enable() {
    return;
  }
  build_module_graph_artifact
    .side_effects_state_artifact
    .enable_side_effects_preservation_tracking();

  let module_graph = &build_module_graph_artifact.module_graph;

  let mut mockers_by_target: IdentifierMap<Vec<Option<ModuleIdentifier>>> =
    IdentifierMap::default();
  for (dep_id, dep) in module_graph.dependencies() {
    if let Some(mock_dep) = dep.downcast_ref::<MockModuleIdDependency>()
      && mock_dep.is_mock_target()
      && let Some(conn) = module_graph.connection_by_dependency_id(&dep_id)
      && let target = *conn.module_identifier()
      && let Some(module) = module_graph.module_by_identifier(&target)
      && module_declared_side_effect_free(module.as_ref()) == Some(true)
    {
      mockers_by_target
        .entry(target)
        .or_default()
        .push(conn.original_module_identifier);
    }
  }

  if mockers_by_target.is_empty() {
    return;
  }

  let Some(global_entries) = global_entries.filter(|_| {
    compilation.entries.len() > 1
      && !compilation.entries.values().any(|entry| {
        entry
          .options
          .depend_on
          .as_ref()
          .is_some_and(|depend_on| !depend_on.is_empty())
      })
  }) else {
    for target in mockers_by_target.into_keys() {
      build_module_graph_artifact
        .side_effects_state_artifact
        .preserve_side_effects(target, SideEffectsPreserveScope::Global);
    }
    return;
  };

  // Stage 1: map entry roots and reverse-BFS from mockers to find reaching entries per target.
  let mut global_roots = IdentifierSet::default();
  let mut root_to_entries: IdentifierMap<Vec<usize>> = IdentifierMap::default();
  let mut entry_roots: Vec<Vec<ModuleIdentifier>> = Vec::new();

  for dep_id in compilation.global_entry.all_dependencies() {
    if let Some(module_id) = module_graph.module_identifier_by_dependency_id(dep_id) {
      global_roots.insert(*module_id);
    }
  }

  for (name, entry_data) in &compilation.entries {
    let mut roots = Vec::new();
    collect_entry_roots(module_graph, entry_data.all_dependencies(), &mut roots);
    if global_entries.contains(name) {
      global_roots.extend(roots);
      continue;
    }
    let idx = entry_roots.len();
    for &root in &roots {
      root_to_entries.entry(root).or_default().push(idx);
    }
    entry_roots.push(roots);
  }

  let non_global_entry_count = entry_roots.len();
  let mut global_targets = Vec::new();
  let mut scoped_groups: FxHashMap<Vec<usize>, Vec<ModuleIdentifier>> = FxHashMap::default();

  for (target, mockers) in mockers_by_target {
    let mut is_global = false;
    let mut visited = IdentifierSet::default();
    let mut queue = VecDeque::new();
    for mocker in mockers {
      let Some(mocker_id) = mocker else {
        is_global = true;
        break;
      };
      if visited.insert(mocker_id) {
        queue.push_back(mocker_id);
      }
    }

    let mut reaching_entries = FxHashSet::default();
    if !is_global {
      while let Some(curr) = queue.pop_front() {
        if global_roots.contains(&curr) {
          is_global = true;
          break;
        }
        if let Some(entries) = root_to_entries.get(&curr) {
          reaching_entries.extend(entries.iter().copied());
          if non_global_entry_count > 0 && reaching_entries.len() == non_global_entry_count {
            is_global = true;
            break;
          }
        }
        for conn in module_graph.get_incoming_connections(&curr) {
          let Some(origin) = conn.original_module_identifier else {
            continue;
          };
          if is_non_executing_weak_dep(module_graph.dependency_by_id(&conn.dependency_id)) {
            continue;
          }
          if visited.insert(origin) {
            queue.push_back(origin);
          }
        }
      }
    }

    if is_global {
      global_targets.push(target);
    } else if !reaching_entries.is_empty() {
      let mut key: Vec<usize> = reaching_entries.into_iter().collect();
      key.sort_unstable();
      scoped_groups.entry(key).or_default().push(target);
    }
  }

  for target in global_targets {
    build_module_graph_artifact
      .side_effects_state_artifact
      .preserve_side_effects(target, SideEffectsPreserveScope::Global);
  }

  if scoped_groups.is_empty() {
    return;
  }

  // Stage 2: single multi-source reverse BFS from all scoped targets to build `cone_adj`,
  // which contains only edges on paths reaching at least one scoped target (excluding pure leaves).
  let module_graph = &build_module_graph_artifact.module_graph;
  let mut cone_visited = IdentifierSet::default();
  let mut cone_queue = VecDeque::new();
  for targets in scoped_groups.values() {
    for &target in targets {
      if cone_visited.insert(target) {
        cone_queue.push_back(target);
      }
    }
  }

  let mut cone_adj: IdentifierMap<Vec<ModuleIdentifier>> = IdentifierMap::default();
  while let Some(curr) = cone_queue.pop_front() {
    let incoming = module_graph.get_incoming_connections_by_origin_module(&curr);
    for (&origin, connections) in incoming.modules() {
      let has_exec_edge = connections
        .iter()
        .any(|conn| !is_non_executing_weak_dep(module_graph.dependency_by_id(&conn.dependency_id)));
      if !has_exec_edge {
        continue;
      }
      cone_adj.entry(origin).or_default().push(curr);
      if cone_visited.insert(origin) {
        cone_queue.push_back(origin);
      }
    }
  }

  // Stage 3: forward BFS on `cone_adj` per unique reaching-entry group (seeded with both
  // the group's entry roots and `global_roots` so setupFiles dynamic imports are preserved).
  let global_cone_seeds: Vec<ModuleIdentifier> = global_roots
    .into_iter()
    .filter(|root| cone_visited.contains(root))
    .collect();

  for (entry_indices, targets) in scoped_groups {
    let mut preserved = IdentifierSet::default();
    let mut queue = VecDeque::new();

    for &root in &global_cone_seeds {
      if preserved.insert(root) {
        queue.push_back(root);
      }
    }
    for idx in entry_indices {
      for &root in &entry_roots[idx] {
        if cone_visited.contains(&root) && preserved.insert(root) {
          queue.push_back(root);
        }
      }
    }

    while let Some(curr) = queue.pop_front() {
      if let Some(neighbors) = cone_adj.get(&curr) {
        for &next in neighbors {
          if preserved.insert(next) {
            queue.push_back(next);
          }
        }
      }
    }

    let preserved = Arc::new(preserved);
    for target in targets {
      build_module_graph_artifact
        .side_effects_state_artifact
        .preserve_side_effects(
          target,
          SideEffectsPreserveScope::Scoped(Arc::clone(&preserved)),
        );
    }
  }
}
