import path from "node:path";

import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  allowedDevOrigins: ["192.168.1.117"],
  turbopack: {
    root: path.resolve(__dirname),
  },
};

export default nextConfig;
