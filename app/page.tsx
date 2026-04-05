import { HomeShellLoader } from "@/components/home-shell-loader";
import { getListings } from "@/lib/server/listings";

export const revalidate = 300;

export default async function Home() {
  const listings = await getListings({ limit: 4000 });

  return <HomeShellLoader initialListings={listings} />;
}
