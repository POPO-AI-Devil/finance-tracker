import { NextResponse } from "next/server";
import { deleteBudgetById, listBudgets } from "@/lib/queries";
import { guardWriteRequest } from "@/lib/request-guard";

export const dynamic = "force-dynamic";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardWriteRequest(request, { requireJsonContentType: false });
  if (blocked) return blocked;

  const { id } = await context.params;
  const budgetId = Number(id);
  if (!Number.isSafeInteger(budgetId) || budgetId <= 0) {
    return NextResponse.json({ error: "预算 ID 无效" }, { status: 400 });
  }

  const deleted = deleteBudgetById(budgetId);
  if (!deleted) {
    return NextResponse.json({ error: "预算设置不存在" }, { status: 404 });
  }

  return NextResponse.json({ deletedId: deleted.id, budgets: listBudgets() });
}
