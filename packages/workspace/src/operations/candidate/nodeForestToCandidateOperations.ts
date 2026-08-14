import { textFragmentToPmJson, type BaseNode } from "@repo/engine/nodes";
import {
  parseCandidateOperations,
  type CandidateOperation,
  type CandidateParagraphAttr,
  type CandidateTextMark,
} from "./candidateOperation";

interface PmMarkJson {
  readonly type: CandidateTextMark["type"];
  readonly attrs?: {
    readonly value?: unknown;
    readonly variableRef?: string | null;
  };
}

interface PmNodeJson {
  readonly type: string;
  readonly text?: string;
  readonly attrs?: Readonly<Record<string, unknown>>;
  readonly marks?: readonly PmMarkJson[];
  readonly content?: readonly PmNodeJson[];
}

interface ParagraphMaterialization {
  readonly id: string;
  readonly text: string;
  readonly marks: readonly {
    readonly from: number;
    readonly to: number;
    readonly mark: CandidateTextMark;
  }[];
  readonly attrs: readonly CandidateParagraphAttr[];
}

interface TextMaterialization {
  readonly paragraphs: readonly ParagraphMaterialization[];
  readonly lists: readonly {
    readonly kind: "bullet" | "ordered";
    readonly paragraphIds: readonly string[];
  }[];
}

/**
 * Convert a detached native-node forest into the closed candidate vocabulary.
 * The input may be in any order; output is stable parent-first DFS using the
 * input order as the root/sibling tie-break. Live text fragments are read once
 * into pure data and never escape in the returned operations.
 */
export function nodeForestToCandidateOperations(
  forest: readonly BaseNode[],
): readonly CandidateOperation[] {
  const byId = new Map<string, BaseNode>();
  const inputOrder = new Map<string, number>();
  forest.forEach((node, index) => {
    if (byId.has(node.id)) throw new Error(`Duplicate node id "${node.id}"`);
    byId.set(node.id, node);
    inputOrder.set(node.id, index);
  });

  const children = new Map<string | null, BaseNode[]>();
  for (const node of forest) {
    if (node.parentId !== null && !byId.has(node.parentId)) {
      throw new Error(
        `Node "${node.id}" has missing parent "${node.parentId}"`,
      );
    }
    const list = children.get(node.parentId) ?? [];
    list.push(node);
    children.set(node.parentId, list);
  }
  for (const list of children.values()) {
    list.sort(
      (left, right) => inputOrder.get(left.id)! - inputOrder.get(right.id)!,
    );
  }

  assertAcyclic(forest, byId);

  const operations: CandidateOperation[] = [];
  const emit = (node: BaseNode): void => {
    const {
      text,
      componentSet,
      componentVariant,
      componentLayer,
      instance,
      instanceOverrides,
      componentPropertyDefs,
      componentPropertyRefs,
      componentProperties,
      valueSources,
      variableModeOverrides,
      ...candidateComponents
    } = node.components;
    if (
      componentSet !== undefined ||
      componentVariant !== undefined ||
      componentLayer !== undefined ||
      instance !== undefined ||
      instanceOverrides !== undefined ||
      componentPropertyDefs !== undefined ||
      componentPropertyRefs !== undefined ||
      componentProperties !== undefined ||
      valueSources !== undefined ||
      variableModeOverrides !== undefined
    ) {
      throw new Error(
        `Node "${node.id}" contains reference-only component or variable definitions`,
      );
    }

    operations.push({
      kind: "insertNode",
      node: {
        id: node.id,
        type: node.type,
        name: node.name,
        parentId: node.parentId,
        components: structuredClone(candidateComponents),
      },
    });

    if (text) {
      operations.push({
        kind: "updateComponent",
        nodeId: node.id,
        patch: {
          component: "text",
          value: {
            autoResize: text.autoResize,
            verticalAlign: text.verticalAlign,
            textTruncation: text.textTruncation,
            maxLines: text.maxLines,
            leadingTrim: text.leadingTrim,
            hangingPunctuation: text.hangingPunctuation,
            hangingList: text.hangingList,
          },
        },
      });
      const materialized = materializeText(
        textFragmentToPmJson(text.doc) as PmNodeJson,
        node.id,
      );
      operations.push({
        kind: "setTextContent",
        nodeId: node.id,
        document: {
          paragraphs: materialized.paragraphs.map(({ id, text: content }) => ({
            id,
            text: content,
          })),
        },
      });
      for (const paragraph of materialized.paragraphs) {
        for (const run of paragraph.marks) {
          operations.push({
            kind: "applyTextMark",
            nodeId: node.id,
            range: {
              paragraphId: paragraph.id,
              from: run.from,
              to: run.to,
            },
            mark: run.mark,
          });
        }
        for (const attr of paragraph.attrs) {
          operations.push({
            kind: "applyParagraphAttr",
            nodeId: node.id,
            paragraphId: paragraph.id,
            attr,
          });
        }
      }
      for (const list of materialized.lists) {
        operations.push({
          kind: "applyListKind",
          nodeId: node.id,
          paragraphIds: list.paragraphIds,
          listKind: list.kind,
        });
      }
    }

    for (const child of children.get(node.id) ?? []) emit(child);
  };

  for (const root of children.get(null) ?? []) emit(root);
  return parseCandidateOperations(operations);
}

function assertAcyclic(
  forest: readonly BaseNode[],
  byId: ReadonlyMap<string, BaseNode>,
): void {
  const states = new Map<string, 0 | 1 | 2>();
  const visit = (id: string): void => {
    if (states.get(id) === 1)
      throw new Error(`Node forest contains a cycle at "${id}"`);
    if (states.get(id) === 2) return;
    states.set(id, 1);
    const parentId = byId.get(id)?.parentId;
    if (parentId !== null && parentId !== undefined) visit(parentId);
    states.set(id, 2);
  };
  forest.forEach(({ id }) => visit(id));
}

function materializeText(doc: PmNodeJson, nodeId: string): TextMaterialization {
  if (doc.type !== "doc")
    throw new Error(`Text node "${nodeId}" has a non-document root`);
  const paragraphs: ParagraphMaterialization[] = [];
  const lists: { kind: "bullet" | "ordered"; paragraphIds: string[] }[] = [];

  const appendParagraph = (paragraph: PmNodeJson): string => {
    if (paragraph.type !== "paragraph") {
      throw new Error(`Text node "${nodeId}" contains an invalid paragraph`);
    }
    const id = `${nodeId}:paragraph:${paragraphs.length}`;
    let text = "";
    const marks: Array<{
      from: number;
      to: number;
      mark: CandidateTextMark;
    }> = [];
    for (const run of paragraph.content ?? []) {
      if (run.type !== "text")
        throw new Error(`Paragraph "${id}" contains a non-text inline node`);
      const from = text.length;
      const runText = run.text ?? "";
      text += runText;
      const to = text.length;
      for (const mark of run.marks ?? []) {
        marks.push({
          from,
          to,
          mark: {
            type: mark.type,
            value: structuredClone(mark.attrs?.value),
            variableRef: mark.attrs?.variableRef ?? null,
          } as CandidateTextMark,
        });
      }
    }
    const attrs: CandidateParagraphAttr[] = [];
    const textAlign = paragraph.attrs?.textAlign;
    if (textAlign !== undefined) {
      attrs.push({
        type: "textAlign",
        value: textAlign as Extract<
          CandidateParagraphAttr,
          { type: "textAlign" }
        >["value"],
      });
    }
    const paragraphSpacing = paragraph.attrs?.paragraphSpacing;
    if (paragraphSpacing !== undefined) {
      attrs.push({
        type: "paragraphSpacing",
        value: paragraphSpacing as number,
      });
    }
    const paragraphIndent = paragraph.attrs?.paragraphIndent;
    if (paragraphIndent !== undefined) {
      attrs.push({ type: "paragraphIndent", value: paragraphIndent as number });
    }
    paragraphs.push({ id, text, marks, attrs });
    return id;
  };

  const appendBlock = (block: PmNodeJson, listDepth = 0): void => {
    if (block.type === "paragraph") {
      appendParagraph(block);
      return;
    }
    if (block.type !== "bullet_list" && block.type !== "ordered_list") {
      throw new Error(
        `Text node "${nodeId}" contains unsupported block "${block.type}"`,
      );
    }
    if (listDepth > 0) {
      throw new Error(
        `Text node "${nodeId}" contains a nested list not supported by CandidateOperation V1`,
      );
    }
    if (block.type === "ordered_list" && (block.attrs?.order ?? 1) !== 1) {
      throw new Error(
        `Text node "${nodeId}" contains a list order not supported by CandidateOperation V1`,
      );
    }
    if (
      block.type === "bullet_list" &&
      (block.attrs?.bulletStyle ?? "dot") !== "dot"
    ) {
      throw new Error(
        `Text node "${nodeId}" contains a bullet style not supported by CandidateOperation V1`,
      );
    }
    const paragraphIds: string[] = [];
    for (const item of block.content ?? []) {
      if (item.type !== "list_item")
        throw new Error(`Text node "${nodeId}" contains an invalid list item`);
      const directParagraphs = (item.content ?? []).filter(
        ({ type }) => type === "paragraph",
      );
      if (directParagraphs.length !== 1) {
        throw new Error(
          `Text node "${nodeId}" contains a list item with multiple paragraphs not supported by CandidateOperation V1`,
        );
      }
      if (
        (item.attrs?.listStyle ?? null) !== null ||
        (item.attrs?.listSpacing ?? 0) !== 0
      ) {
        throw new Error(
          `Text node "${nodeId}" contains list-item styling not supported by CandidateOperation V1`,
        );
      }
      for (const child of item.content ?? []) {
        if (child.type === "paragraph")
          paragraphIds.push(appendParagraph(child));
        else appendBlock(child, listDepth + 1);
      }
    }
    if (paragraphIds.length > 0) {
      lists.push({
        kind: block.type === "bullet_list" ? "bullet" : "ordered",
        paragraphIds,
      });
    }
  };

  let previousListType: "bullet_list" | "ordered_list" | null = null;
  for (const block of doc.content ?? []) {
    const currentListType =
      block.type === "bullet_list" || block.type === "ordered_list"
        ? block.type
        : null;
    if (currentListType !== null && currentListType === previousListType) {
      throw new Error(
        `Text node "${nodeId}" contains adjacent ${currentListType === "ordered_list" ? "ordered" : "bullet"} lists not supported by CandidateOperation V1`,
      );
    }
    appendBlock(block);
    previousListType = currentListType;
  }
  if (paragraphs.length === 0) {
    paragraphs.push({
      id: `${nodeId}:paragraph:0`,
      text: "",
      marks: [],
      attrs: [],
    });
  }
  return { paragraphs, lists };
}
