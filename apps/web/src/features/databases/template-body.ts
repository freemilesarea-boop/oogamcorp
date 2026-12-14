/** 본문 텍스트 ↔ Tiptap JSON (문단 단위, 간단 편집용) */
export function textToDoc(text: string): { type: 'doc'; content: unknown[] } | null {
  const paras = text.replace(/\r\n/g, '\n').split('\n');
  if (!text.trim()) return null;
  return { type: 'doc', content: paras.map((p) => (p ? { type: 'paragraph', content: [{ type: 'text', text: p }] } : { type: 'paragraph' })) };
}
export function docToText(doc: unknown): string {
  const walk = (n: unknown): string => {
    if (!n || typeof n !== 'object') return '';
    const node = n as { type?: string; text?: string; content?: { type?: string }[] };
    if (node.type === 'text') return node.text ?? '';
    if (node.type === 'hardBreak') return '\n';
    const kids = node.content ?? [];
    const inline = kids.every((k) => k?.type === 'text' || k?.type === 'hardBreak' || k?.type === 'mention');
    return kids.map(walk).join(inline ? '' : '\n');
  };
  return walk(doc);
}
