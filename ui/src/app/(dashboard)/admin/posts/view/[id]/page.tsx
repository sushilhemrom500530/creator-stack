import AdminPostDetails from "@/components/dashboard/admin/posts/post-details";

export default async function AdminPostDetailsPage({ params }: { params: Promise<{ id: string }> }) {
    return <AdminPostDetails id={(await params).id} />;
}
