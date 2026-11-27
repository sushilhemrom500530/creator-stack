import PostDetails from "@/components/dashboard/user/posts/post-details";

export default async function PostDetailsPage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    return <PostDetails key={id} id={id} />;
}
