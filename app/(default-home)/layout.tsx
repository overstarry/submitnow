import LocaleLayout, { viewport } from "@/app/[locale]/layout";
import { DEFAULT_LOCALE } from "@/i18n/routing";

export { viewport };

export default function DefaultHomeLayout({ children }: { children: React.ReactNode }) {
  return (
    <LocaleLayout params={Promise.resolve({ locale: DEFAULT_LOCALE })}>
      {children}
    </LocaleLayout>
  );
}
