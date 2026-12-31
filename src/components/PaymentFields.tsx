import { isWholeUnitCurrency } from "@/lib/finance";
import { CURRENCIES } from "@/lib/validation";

export const emptyPayment = { provider: "", paymentMethod: "", currency: "CNY", originalAmount: "" };
export type PaymentForm = typeof emptyPayment;

const providers = ["OpenAI", "Anthropic", "Google", "Microsoft", "Apple", "阿里云", "腾讯云", "AWS", "Cloudflare", "GitHub"];
const methods = ["支付宝", "微信", "信用卡", "借记卡", "PayPal", "Apple Pay", "其他"];
const control = "block mt-1 w-full h-10 px-3 text-sm border border-[var(--lp-hairline-strong)] rounded-[var(--lp-radius-sm)] bg-[var(--lp-canvas)] text-[var(--lp-ink-primary)] focus:outline-none focus:border-[var(--lp-accent)] focus:ring-2 focus:ring-[var(--lp-accent-ring)]";

export function ProviderFilter({ values, value, onChange }: {
  values: string[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <select aria-label="按服务商筛选" value={value} onChange={e => onChange(e.target.value)}
      className="h-9 max-w-48 rounded-[var(--lp-radius-sm)] border border-[var(--lp-glass-border)] bg-[var(--lp-surface)] text-[var(--lp-ink-primary)] px-3 text-sm">
      <option value="">全部服务商</option>
      {values.map(name => <option key={name}>{name}</option>)}
    </select>
  );
}

export function PaymentFields({ form, update, suggestions }: {
  form: PaymentForm;
  update: (fields: Partial<PaymentForm>) => void;
  suggestions: string[];
}) {
  const whole = isWholeUnitCurrency(form.currency);
  return (
    <div className="grid grid-cols-2 gap-4 text-xs font-medium text-slate-700">
      <label>服务商 / 厂家
        <input className={control} list="providers" maxLength={60} value={form.provider}
          onChange={e => update({ provider: e.target.value })} placeholder="选择或输入名称" />
        <datalist id="providers">
          {Array.from(new Set([...suggestions, ...providers])).map(name => <option key={name} value={name} />)}
        </datalist>
      </label>
      <label>支付方式
        <input className={control} list="methods" maxLength={60} value={form.paymentMethod}
          onChange={e => update({ paymentMethod: e.target.value })} placeholder="选择或输入方式" />
        <datalist id="methods">
          {methods.map(name => <option key={name} value={name} />)}
        </datalist>
      </label>
      <label>币种
        <select className={control} value={form.currency} onChange={e => update({ currency: e.target.value, originalAmount: "" })}>
          {CURRENCIES.map(code => <option key={code}>{code}</option>)}
        </select>
      </label>
      {form.currency !== "CNY" && (
        <label>原币金额（{form.currency}） *
          <input required className={control} inputMode={whole ? "numeric" : "decimal"} value={form.originalAmount}
            onChange={e => update({ originalAmount: e.target.value })} placeholder={whole ? "整数金额" : "0.00"} />
        </label>
      )}
    </div>
  );
}
