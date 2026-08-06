import './Badge.css'

export type BadgeVariant = 'success' | 'warning' | 'danger' | 'neutral'

interface BadgeProps {
  label: string
  variant: BadgeVariant
}

// مكوّن badge عام بالكامل - بس label ولون، بدون أي معرفة بمنطق مخزون أو صيانة أو ضمان
// كل وحدة مسؤولة عن تحويل حالتها الخاصة (متوفر/قيد الصيانة/سارية...) لـ variant عند نقطة الاستخدام
export default function Badge({ label, variant }: BadgeProps): React.JSX.Element {
  return <span className={`badge badge--${variant}`}>{label}</span>
}
