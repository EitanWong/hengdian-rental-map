declare module "@amap/amap-jsapi-loader" {
  export interface AMapPixel {
    x: number;
    y: number;
  }

  export interface AMapMarker {
    on(event: string, handler: () => void): void;
    setExtData(data: Record<string, unknown>): void;
    getExtData(): Record<string, unknown>;
    setContent(content: string | HTMLElement): void;
  }

  export interface AMapMap {
    addControl(control: unknown): void;
    destroy(): void;
    getBounds(): {
      getSouthWest(): { lng: number; lat: number };
      getNorthEast(): { lng: number; lat: number };
    };
    getZoom(): number;
    on(event: string, handler: () => void): void;
    panTo(position: [number, number]): void;
  }

  export interface AMapMarkerCluster {
    setMap(map: null): void;
  }

  export interface MarkerRenderContext {
    marker: AMapMarker;
  }

  export interface ClusterRenderContext {
    count: number;
    marker: AMapMarker;
    clusterData: Array<{ marker?: AMapMarker }>;
  }

  export interface AMapNamespace {
    Map: new (
      element: HTMLDivElement,
      options: Record<string, unknown>,
    ) => AMapMap;
    Marker: new (options: Record<string, unknown>) => AMapMarker;
    MarkerCluster: new (
      map: AMapMap,
      markers: AMapMarker[],
      options: {
        gridSize: number;
        renderMarker(context: MarkerRenderContext): void;
        renderClusterMarker(context: ClusterRenderContext): void;
      },
    ) => AMapMarkerCluster;
    Pixel: new (x: number, y: number) => AMapPixel;
    Scale: new () => unknown;
    ToolBar: new (options: Record<string, unknown>) => unknown;
  }

  interface LoaderOptions {
    key: string;
    version?: string;
    plugins?: string[];
  }

  const AMapLoader: {
    load(options: LoaderOptions): Promise<AMapNamespace>;
  };

  export default AMapLoader;
}
