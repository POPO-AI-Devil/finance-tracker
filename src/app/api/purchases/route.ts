import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { categories, purchases } from "@/db/schema";
import { MAX_SMALL_BODY_BYTES, readJsonBodyWithLimit } from "@/lib/backup";
import { getLatestPurchase, listPurchasesPage } from "@/lib/queries";
import { guardWriteRequest, serverErrorResponse } from "@/lib/request-guard";
import {
  parsePurchaseFilterParams,
  parsePurchasePaginationParams,
  validatePurchasePayload,
} from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const parsedFilters = parsePurchaseFilterParams(searchParams);
  if (!parsedFilters.ok) {
    return NextResponse.json({ error: parsedFilters.error }, { status: 400 });
  }

  const parsedPagination = parsePurchasePaginationParams(searchParams);
  if (!parsedPagination.ok) {
    return NextResponse.json({ error: parsedPagination.error }, { status: 400 });
  }

  try {
    const result = listPurchasesPage(parsedFilters.data, parsedPagination.data);
    const latestPurchase = getLatestPurchase();

    return NextResponse.json({
      purchases: result.items,
      totalCents: result.totalCents,
      count: result.totalCount,
      totalCount: result.totalCount,
      page: result.page,
      pageSize: result.pageSize,
      totalPages: result.totalPages,
      latestPurchase,
    });
  } catch (err) {
    return serverErrorResponse("purchases:get", err, "加载购物记录失败，请查看服务端日志");
  }
}

export async function POST(request: Request) {
  const blocked = guardWriteRequest(request);
  if (blocked) return blocked;

  const bodyRes = await readJsonBodyWithLimit(request, MAX_SMALL_BODY_BYTES);
  if (!bodyRes.ok) {
    return NextResponse.json({ error: bodyRes.error }, { status: bodyRes.status });
  }
  if (bodyRes.empty) {
    return NextResponse.json({ error: "请求体不能为空" }, { status: 400 });
  }

  const parsed = validatePurchasePayload(bodyRes.data);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  try {
    const db = getDb();
    const category = db
      .select()
      .from(categories)
      .where(eq(categories.id, parsed.data.categoryId))
      .get();
    if (!category) {
      return NextResponse.json({ error: "所选分类不存在" }, { status: 400 });
    }

    const now = new Date().toISOString();
    const inserted = db
      .insert(purchases)
      .values({
        ...parsed.data,
        createdAt: now,
        updatedAt: now,
      })
      .returning()
      .get();

    return NextResponse.json(
      {
        purchase: {
          ...inserted,
          categoryName: category.name,
          categoryColor: category.color,
        },
      },
      { status: 201 },
    );
  } catch (err) {
    return serverErrorResponse("purchases:post", err, "创建购物记录失败，请查看服务端日志");
  }
}
