interface PlaceholderPageProps {
  title: string
}

export default function PlaceholderPage({ title }: PlaceholderPageProps): JSX.Element {
  return (
    <div>
      <h1 style={{ color: 'var(--color-primary)' }}>{title}</h1>
      <p style={{ color: 'var(--color-text-muted)' }}>هاد القسم لسا ما تم بناؤه.</p>
    </div>
  )
}
