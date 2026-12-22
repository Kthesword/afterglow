/// <reference types="vite/client" />
interface ImportMetaEnv {
  /** Points the game at another server, such as http://localhost:8787. */
  readonly VITE_API_URL?: string;
}
