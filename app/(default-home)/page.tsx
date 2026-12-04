import Home, { generateMetadata as homeMetadata } from "@/app/[locale]/page";
import { DEFAULT_LOCALE } from "@/i18n/routing";

const params = Promise.resolve({ locale: DEFAULT_LOCALE });

export function generateMetadata() {
  return homeMetadata({ params });
}

export default function DefaultHome() {
  return <Home params={params} />;
}
