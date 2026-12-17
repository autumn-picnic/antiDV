import { redirect } from 'next/navigation'

// Keep previously shared links usable while the collection is being prepared.
export default function StoryDetailPage() {
    redirect('/stories')
}
