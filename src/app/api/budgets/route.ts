import { NextResponse } from "next/server";
import { resolveBudgetForMonth } from "@/lib/budgets";
import { MAX_SMALL_BODY_BYTES, readJsonBodyWithLimit } from "@/lib/backup";
import { listCategoriesWithUsage, listBudgets, saveBudgetsBatch, upsertBudget } from "@/lib/queries";
import { guardWriteRequest, serverErrorResponse } from "@/lib/request-guard";
import {
  parseMonthQueryParam,
  validateBudgetBatchPayload,
  validateBudgetPayload,
} from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const monthRes = parseMonthQueryParam(searchParams);
  if (!monthRes.ok) {
    return NextResponse.json({ error: monthRes.error }, { status: 400 });
  }

  try {
    const budgetsList = listBudgets();
    if (!monthRes.data.month) {
      return NextResponse.json({ budgets: budgetsList });
    }

    const month = monthRes.data.month;
    const categories = listCategoriesWithUsage();
    const byCategory: Record<number, ReturnType<typeof resolveBudgetForMonth>> = {};
    for (const cat of categories) {
      byCategory[cat.id] = resolveBudgetForMonth(budgetsList, cat.id, month);
    }

    return NextResponse.json({
      budgets: budgetsList,
      resolved: {
        month,
        total: resolveBudgetForMonth(budgetsList, null, month),
        byCategory,
      },
    });
  } catch (err) {
    return serverErrorResponse("budgets:get", err, "加载预算设置失败，请查看服务端日志");
  }
}

export async function PUT(request: Request) {
  const blocked = guardWriteRequest(request);
  if (blocked) return blocked;

  const bodyRes = await readJsonBodyWithLimit(request, MAX_SMALL_BODY_BYTES);
  if (!bodyRes.ok) {
    return NextResponse.json({ error: bodyRes.error }, { status: bodyRes.status });
  }

  if (
    bodyRes.empty ||
    !bodyRes.data ||
    typeof bodyRes.data !== "object" ||
    Array.isArray(bodyRes.data)
  ) {
    return NextResponse.json({ error: "请求体格式无效" }, { status: 400 });
  }

  try {
    if ("items" in bodyRes.data) {
      const parsedBatch = validateBudgetBatchPayload(bodyRes.data);
      if (!parsedBatch.ok) {
        return NextResponse.json({ error: parsedBatch.error }, { status: 400 });
      }
      const saved = saveBudgetsBatch(parsedBatch.data.month, parsedBatch.data.items);
      if (!saved.ok) {
        return NextResponse.json({ error: saved.error }, { status: saved.status });
      }
      return NextResponse.json({ budgets: saved.budgets });
    }

    const parsedSingle = validateBudgetPayload(bodyRes.data);
    if (!parsedSingle.ok) {
      return NextResponse.json({ error: parsedSingle.error }, { status: 400 });
    }
    const saved = upsertBudget(parsedSingle.data);
    if (!saved.ok) {
      return NextResponse.json({ error: saved.error }, { status: saved.status });
    }
    return NextResponse.json({ budget: saved.budget, budgets: listBudgets() });
  } catch (err) {
    return serverErrorResponse("budgets:put", err, "保存预算设置失败，请查看服务端日志");
  }
}
