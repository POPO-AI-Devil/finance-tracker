import { handleBatchPostRequest } from "@/lib/batch";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return handleBatchPostRequest(request, "subscriptions", "execute");
}
