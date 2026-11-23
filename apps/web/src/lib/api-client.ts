"use client";

import { createApiClient } from "@sakini/api-client";

/** Web 版の API クライアント（同一オリジン、Cookie のセッションで認証） */
export const api = createApiClient();
