import { redirect } from 'next/navigation'
import { HOME_PATH } from '@/lib/oikos/casa'

export default function RootPage() {
  redirect(HOME_PATH)
}
