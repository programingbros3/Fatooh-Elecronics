import { Navigate } from 'react-router'
import { useAuth } from '../context/AuthContext'

export default function ProtectedRoute({ children }: { children: React.JSX.Element }): React.JSX.Element {
  const { user } = useAuth()
  if (!user) return <Navigate to="/login" replace />
  return children
}
