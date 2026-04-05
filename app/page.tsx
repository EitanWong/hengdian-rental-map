import { HomeShell } from "@/components/home-shell";
import { getListings } from "@/lib/server/listings";

export const revalidate = 300;

export default async function Home() {
  const listings = await getListings({ limit: 4000 });

  return <HomeShell initialListings={listings} />;
}
