import { useSceneStore } from '@/store/scene';
import { Section } from '@repo/ui-kit/layout/Section';
import type { SceneNode } from '@/types/nodes';

interface ElementSectionProps {
  node: SceneNode;
}

export default function ElementSection({ node }: ElementSectionProps) {
  const updateNode = useSceneStore((s) => s.updateNode);

  return (
    <>
      <div className="px-4 pt-3 pb-2" style={{ borderBottom: '0.5px solid var(--panel-separator)' }}>
        <input
          type="text"
          value={node.name}
          onChange={(e) => updateNode(node.id, { name: e.target.value })}
          className="w-full text-[13px] font-medium bg-transparent text-foreground px-0 py-0.5 border-none focus:outline-none"
        />
      </div>

      <Section label="Styles">
        <pre className="text-[10px] leading-relaxed text-foreground-muted overflow-auto max-h-64">
          {JSON.stringify(node.styles, null, 2)}
        </pre>
      </Section>
    </>
  );
}
