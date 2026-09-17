export function task6NodeId(id) {
  return /^(?:alg2_(?:mm|rb|brf|brr)_|alg2_m_(?:mm|rb|brf|brr|task6)_)/.test(id);
}

export function task6ArrowId(id) {
  return /^(?:alg2_e_(?:mm|rb|brf|brr)_|alg2_e_m_(?:mm|rb|brf|brr|task6)_)/.test(id);
}

export function createTask6SceneInventory(scene, shapes) {
  return {
    edges: scene.elements.filter(
      ({ id, type, isDeleted }) =>
        type === "arrow" && !isDeleted && task6ArrowId(id),
    ),
    nodes: scene.elements.filter(
      ({ id, type, isDeleted }) =>
        !isDeleted &&
        shapes.has(type) &&
        task6NodeId(id) &&
        id !== "alg2_m_result_gate",
    ),
  };
}

export function hasBoundElement(element, id) {
  return (element?.boundElements ?? []).some((binding) => binding.id === id);
}
