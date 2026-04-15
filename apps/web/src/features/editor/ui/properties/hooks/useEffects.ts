import { generateId } from '@repo/shared/utils/id';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { BLACK, type Effect } from '@repo/paint';

function makeDefaultEffect(type: Effect['type']): Effect {
  switch (type) {
    case 'dropShadow':
      return { id: generateId(), type, visible: true, color: { ...BLACK }, offset: { x: 0, y: 4 }, radius: 4, spread: 0 };
    case 'innerShadow':
      return { id: generateId(), type, visible: true, color: { ...BLACK }, offset: { x: 0, y: 2 }, radius: 4, spread: 0 };
    case 'blur':
      return { id: generateId(), type, visible: true, radius: 4 };
    case 'backgroundBlur':
      return { id: generateId(), type, visible: true, radius: 10 };
  }
}

export function useEffects(nodeId: string) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const effectsComponent = useSceneStore((s) => s.getNode(nodeId)?.components.effects);
  const effects = effectsComponent?.effects ?? [];

  return {
    effects,
    addEffect: (type: Effect['type']) => {
      updateComponent(nodeId, 'effects', { effects: [...effects, makeDefaultEffect(type)] });
    },
    removeEffect: (index: number) => {
      updateComponent(nodeId, 'effects', { effects: effects.filter((_, i) => i !== index) });
    },
    updateEffect: (index: number, patch: Partial<Effect>) => {
      const next = effects.map((e, i) => (i === index ? { ...e, ...patch } as Effect : e));
      updateComponent(nodeId, 'effects', { effects: next });
    },
    toggleEffectVisibility: (index: number) => {
      const next = effects.map((e, i) => (i === index ? { ...e, visible: !e.visible } as Effect : e));
      updateComponent(nodeId, 'effects', { effects: next });
    },
  };
}
