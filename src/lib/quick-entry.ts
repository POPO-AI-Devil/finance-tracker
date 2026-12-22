import type { PaymentForm } from "@/components/PaymentFields";

export interface PurchaseEntryFormState extends PaymentForm {
  name: string;
  amountYuan: string;
  categoryId: number;
  purchaseDate: string;
  channel: string;
  note: string;
}

export interface LastPurchaseTemplate {
  categoryId: number;
  channel: string;
  provider: string;
  currency: string;
  paymentMethod: string;
}

/**
 * Copies category, channel, provider, currency, and paymentMethod from the latest purchase,
 * defaulting purchaseDate to today while leaving name, amounts, and note for the new entry.
 */
export function applyLastPurchaseDefaults(
  currentForm: PurchaseEntryFormState,
  lastPurchase: LastPurchaseTemplate,
  validCategoryIds: ReadonlyArray<number>,
  defaultCategoryId: number,
  today: string,
): PurchaseEntryFormState {
  const categoryId = validCategoryIds.includes(lastPurchase.categoryId)
    ? lastPurchase.categoryId
    : defaultCategoryId;
  return {
    ...currentForm,
    categoryId,
    channel: lastPurchase.channel,
    provider: lastPurchase.provider,
    currency: lastPurchase.currency,
    originalAmount: "",
    paymentMethod: lastPurchase.paymentMethod,
    purchaseDate: today,
  };
}

/**
 * Keeps category, channel, provider, currency, paymentMethod, and purchaseDate after
 * "保存并继续", clearing only name, amounts, and note for rapid consecutive entry.
 */
export function resetFormForSaveAndContinue(
  currentForm: PurchaseEntryFormState,
): PurchaseEntryFormState {
  return {
    ...currentForm,
    name: "",
    amountYuan: "",
    originalAmount: "",
    note: "",
  };
}
