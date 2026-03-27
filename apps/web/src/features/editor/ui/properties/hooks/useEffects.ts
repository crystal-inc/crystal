import { useSceneStore } from '@/features/editor/scene/stores/scene';
import { BLACK } from '@repo/engine';
import type { Effect } from '@repo/engine/nodes';

const DEFAULT_EFFECTS: Record<Effect['type'], Effect> = {
  dropShadow: { type: 'dropShadow', visible: true, color: { ...BLACK }, offset: { x: 0, y: 4 }, radius: 4, spread: 0 },
  innerShadow: { type: 'innerShadow', visible: true, color: { ...BLACK }, offset: { x: 0, y: 2 }, radius: 4, spread: 0 },
  blur: { type: 'blur', visible: true, radius: 4 },
  backgroundBlur: { type: 'backgroundBlur', visible: true, radius: 10 },
};

export function useEffects(nodeId: string) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const effectsComponent = useSceneStore((s) => s.getNode(nodeId)?.components.effects);
  const effects = effectsComponent?.effects ?? [];

  return {
    effects,
    addEffect: (type: Effect['type']) => {
      updateComponent(nodeId, 'effects', { effects: [...effects, { ...DEFAULT_EFFECTS[type] }] });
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
