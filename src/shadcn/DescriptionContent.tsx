import type { ReactNode } from 'react'
import type { DescriptionDocument, DescriptionNode } from '../core/descriptions.js'

/** Only the supported document vocabulary becomes markup; text remains React text. */
export function DescriptionContent({ content }: { content: DescriptionDocument }) {
  const render = (node: DescriptionNode, key: number): ReactNode => {
    const children = node.content?.map(render)
    switch (node.type) {
      case 'text': {
        let text: ReactNode = node.text
        if (node.marks?.includes('bold')) text = <strong>{text}</strong>
        if (node.marks?.includes('italic')) text = <em>{text}</em>
        return <span key={key}>{text}</span>
      }
      case 'paragraph': return <p key={key}>{children || <br />}</p>
      case 'bulletList': return <ul key={key}>{children}</ul>
      case 'orderedList': return <ol key={key}>{children}</ol>
      case 'listItem': return <li key={key}>{children}</li>
      default: return null
    }
  }
  return <div className="workbench-description whitespace-normal break-words text-left text-sm font-normal">
    {content.version === 1 && content.content.map(render)}
  </div>
}
