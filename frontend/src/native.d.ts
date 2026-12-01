export {};

type NfcEvent =
  | { type: "card"; data: string }
  | { type: "state"; message?: string }
  | { type: "error"; message?: string };

type BleEvent =
  | { type: "started" }
  | { type: "stopped" }
  | { type: "peers"; data: BlePeer[] }
  | { type: "card"; data: string; peerId?: string }
  | { type: "state"; message?: string }
  | { type: "error"; message?: string };

declare global {
  interface BlePeer {
    id: string;
    name: string;
    distance: number;
    rssi: number;
  }

  interface Window {
    /**
     * Injected by build/android/.../MainActivity.java on Android.
     * Absent on desktop and in a plain browser.
     */
    NativeNfc?: {
      isAvailable(): boolean;
      startPresent(payload: string): void;
      startRead(): void;
      stop(): void;
      mode(): string;
    };
    /**
     * Opens a custom scheme and reports whether a handler existed.
     * Used to fall back to the web profile when the app is not installed.
     */
    NativeLinks?: {
      openExternal(url: string): boolean;
    };
    /**
     * BLE proximity radar. Advertises + scans while the radar screen is open.
     */
    NativeBle?: {
      isAvailable(): boolean;
      start(name: string, cardJson: string): void;
      stop(): void;
      connect(id: string): void;
    };
    __infoboxNfc?: (evt: NfcEvent) => void;
    __infoboxBle?: (evt: BleEvent) => void;
  }
}
