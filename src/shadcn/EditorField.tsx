import type { ReactNode } from 'react'

/** Shared label/error wiring for native and shadcn controls in scalar forms. */
export function EditorField({ id, label, errors = [], children }: {
  id: string
  label: string
  errors?: readonly unknown[]
  children: (props: { id: string; 'aria-invalid': boolean; 'aria-describedby'?: string }) => ReactNode
}) {
  const messages = errors.filter((error): error is string => typeof error === 'string' && !!error)
  return <div className="space-y-1">
    <label htmlFor={id}>{label}</label>
    {children({ id, 'aria-invalid': messages.length > 0,
      'aria-describedby': messages.length ? `${id}-errors` : undefined })}
    {messages.length > 0 && <p id={`${id}-errors`} role="alert" className="text-sm text-destructive">
      {messages.join(' ')}</p>}
  </div>
}
