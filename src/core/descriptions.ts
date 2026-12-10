export interface DescriptionNode { readonly type: string; readonly text?: string | null; readonly marks?: readonly string[] | null; readonly content?: readonly DescriptionNode[] | null }
/** Presentation input accepts generated JSON number representations; only numeric v1 renders. */
export interface DescriptionDocument { readonly version: number | string; readonly content: readonly DescriptionNode[] }

/** Count document text consistently with the server, separating paragraphs by one newline. */
export function descriptionText(content: DescriptionDocument | null): string {
  const paragraphs: string[] = []
  const visit = (node: DescriptionNode) => {
    if (node.type === 'paragraph') paragraphs.push((node.content ?? []).map(child => child.text ?? '').join(''))
    else node.content?.forEach(visit)
  }
  content?.content.forEach(visit)
  return paragraphs.join('\n')
}
