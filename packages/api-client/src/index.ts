import {
  DEFAULT_ERROR_MESSAGES,
  aiChatEnjoyedResponseSchema,
  aiChatResponseSchema,
  aiChatSendResponseSchema,
  adminAreasResponseSchema,
  adminPhaseResponseSchema,
  adminSiteNoticeEmailResponseSchema,
  adminSiteNoticeResponseSchema,
  billingSessionResponseSchema,
  blockListResponseSchema,
  acquaintanceCreateResponseSchema,
  acquaintanceListResponseSchema,
  ageVerificationResponseSchema,
  agentGenerateResponseSchema,
  agentPreviewResponseSchema,
  agentRefreshResponseSchema,
  areaResponseSchema,
  consentResponseSchema,
  termsVersionResponseSchema,
  discoverBonusResponseSchema,
  discoverResponseSchema,
  googlePlayAccountResponseSchema,
  googlePlayPurchaseResponseSchema,
  isApiErrorBody,
  locationStatusSchema,
  okResponseSchema,
  pickResponseSchema,
  picksResponseSchema,
  proposalRespondResponseSchema,
  questionnaireSaveResponseSchema,
  matchingCountResponseSchema,
  referralSummarySchema,
  settingsResponseSchema,
  type AccountDeleteRequest,
  type AdminAiReportResolveRequest,
  type AdminAiChatFlagResolveRequest,
  type AdminAiChatSettingsRequest,
  type AdminConversationFlagResolveRequest,
  type AdminMessageCautionReviewRequest,
  type AdminAreasRequest,
  type AdminAreasResponse,
  type AdminModerationRequest,
  type AdminPhaseRequest,
  type AdminTestMatchingRequest,
  type AdminTesterRequest,
  type AdminPhaseResponse,
  type AdminReferralDecisionRequest,
  type AdminReportResolveRequest,
  type AdminReviewRequest,
  type AdminSiteNoticeEmailResponse,
  type AdminSiteNoticeRequest,
  type AdminSiteNoticeResponse,
  type AgeVerificationRequest,
  type AgeVerificationResponse,
  type AgentGenerateResponse,
  type AgentPreviewResponse,
  type AgentRefreshResponse,
  type AiChatEnjoyedRequest,
  type AiChatEnjoyedResponse,
  type AiChatQuestionRequest,
  type AiChatResponse,
  type AiChatSendResponse,
  type AiReportRequest,
  type ApiErrorCode,
  type BlockListResponse,
  type BlockRequest,
  type AcquaintanceCreateResponse,
  type AcquaintanceListResponse,
  type AcquaintanceRequest,
  type AreaRequest,
  type AreaResponse,
  type BillingCheckoutRequest,
  type BillingSessionResponse,
  type GooglePlayAccountResponse,
  type GooglePlayPurchaseRequest,
  type GooglePlayPurchaseResponse,
  type ConsentRequest,
  type ConsentResponse,
  type TermsVersionResponse,
  type ContactRequest,
  type DeviceReportRequest,
  type DiscoverBonusResponse,
  type DiscoverHideRequest,
  type DiscoverQuery,
  type DiscoverResponse,
  type PushTokenDeleteRequest,
  type PushTokenRequest,
  type FeedbackRequest,
  type LocationConditionRequest,
  type LocationStatus,
  type LocationUpdateRequest,
  type OkResponse,
  type PickRequest,
  type PickResponse,
  type PicksResponse,
  type ProposalRespondRequest,
  type ProposalRespondResponse,
  type QuestionnaireSaveRequest,
  type QuestionnaireSaveResponse,
  type MatchingCountResponse,
  type ReferralSummary,
  type ReportRequest,
  type SettingsResponse,
  type SettingsUpdateRequest,
  type VoiceRequest,
  type WithdrawalChoiceRequest,
} from "@sakini/shared";

/**
 * サキニの利用者向けAPI（Next.js の /api/*）を呼ぶクライアント。
 *   Web：baseUrl を省略し、Cookie のセッションで認証する
 *   Expo：baseUrl に本番のURLを入れ、getAccessToken で Supabase のアクセストークンを渡す
 */

type Schema<T> = { parse: (value: unknown) => T };

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly details?: Record<string, string>;

  constructor(
    code: ApiErrorCode,
    message: string,
    status: number,
    details?: Record<string, string>,
  ) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    if (details) this.details = details;
  }
}

export type ApiClientOptions = {
  /** API のオリジン（例：https://sakini.example）。Web では省略して同一オリジンにする */
  baseUrl?: string;
  /** Bearer トークンを返す関数（Expo 用）。null を返すと Authorization を付けない */
  getAccessToken?: () => Promise<string | null> | string | null;
  fetch?: typeof fetch;
};

export function createApiClient(options: ApiClientOptions = {}) {
  const baseUrl = (options.baseUrl ?? "").replace(/\/$/, "");
  const fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);

  async function request<T>(
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    schema: Schema<T>,
    body?: unknown,
  ): Promise<T> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const token = options.getAccessToken ? await options.getAccessToken() : null;
    if (token) headers.Authorization = `Bearer ${token}`;

    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        credentials: baseUrl ? "omit" : "same-origin",
      });
    } catch {
      throw new ApiError(
        "internal_error",
        "通信できませんでした。電波の良いところでお試しください。",
        0,
      );
    }

    const text = await response.text();
    let json: unknown = undefined;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = undefined;
      }
    }

    if (!response.ok) {
      if (isApiErrorBody(json)) {
        throw new ApiError(
          json.error.code,
          json.error.message,
          response.status,
          json.error.details,
        );
      }
      const code: ApiErrorCode =
        response.status === 401
          ? "unauthorized"
          : response.status === 429
            ? "rate_limited"
            : "internal_error";
      throw new ApiError(code, DEFAULT_ERROR_MESSAGES[code], response.status);
    }

    return schema.parse(json);
  }

  return {
    /** 同意日時と規約バージョンを記録 */
    consent: (body: ConsentRequest): Promise<ConsentResponse> =>
      request("POST", "/api/consent", consentResponseSchema, body),

    /** いまの規約の版（ログインしていなくても読める。設計判断 175） */
    termsVersion: (): Promise<TermsVersionResponse> =>
      request("GET", "/api/consent", termsVersionResponseSchema),

    /** 居住地を保存。提供エリア外なら待機リストに入る */
    setArea: (body: AreaRequest): Promise<AreaResponse> =>
      request("POST", "/api/area", areaResponseSchema, body),

    /** 年齢確認の申請（画像は事前に Storage の id-documents へアップロードしておく） */
    submitAgeVerification: (body: AgeVerificationRequest): Promise<AgeVerificationResponse> =>
      request("POST", "/api/age-verifications", ageVerificationResponseSchema, body),

    /** 質問票を保存（途中保存可） */
    saveQuestionnaire: (body: QuestionnaireSaveRequest): Promise<QuestionnaireSaveResponse> =>
      request("PUT", "/api/questionnaire", questionnaireSaveResponseSchema, body),

    /** 保存した条件（性別・年齢・居住地）に合う人数。少ないときは null（設計判断 136） */
    getMatchingCount: (): Promise<MatchingCountResponse> =>
      request("GET", "/api/questionnaire/matching-count", matchingCountResponseSchema),

    /** 質問票からペルソナを生成し、新バージョンとして保存 */
    generateAgent: (): Promise<AgentGenerateResponse> =>
      request("POST", "/api/agent/generate", agentGenerateResponseSchema, {}),

    /** 質問票を直したあとに、あなたのAIを作り直す（質問票が変わっていなければ何もしない） */
    refreshAgent: (): Promise<AgentRefreshResponse> =>
      request("POST", "/api/agent/refresh", agentRefreshResponseSchema, {}),

    /** テスト相手とのサンプル会話を生成（保存しない） */
    previewAgent: (): Promise<AgentPreviewResponse> =>
      request("POST", "/api/agent/preview", agentPreviewResponseSchema, {}),

    /** 通知設定とお相手探しのお休み、さがすに出るか */
    updateSettings: (body: SettingsUpdateRequest): Promise<SettingsResponse> =>
      request("PATCH", "/api/settings", settingsResponseSchema, body),

    /** 位置情報の今の設定（使っているか・距離の条件・最後に更新した日時。場所は返らない。設計判断 118） */
    getLocation: (): Promise<LocationStatus> =>
      request("GET", "/api/location", locationStatusSchema),

    /** 場所を更新する（端末の中で丸めたマスの番号だけを送る。はじめては agreed: true が要る） */
    updateLocation: (body: LocationUpdateRequest): Promise<LocationStatus> =>
      request("PUT", "/api/location", locationStatusSchema, body),

    /** お相手の距離の条件を変える（null はこだわらない） */
    setLocationCondition: (body: LocationConditionRequest): Promise<LocationStatus> =>
      request("PATCH", "/api/location", locationStatusSchema, body),

    /** 位置情報を使うのをやめる（場所と条件をすぐ消す） */
    stopLocation: (): Promise<LocationStatus> =>
      request("DELETE", "/api/location", locationStatusSchema),

    discover: {
      /**
       * さがすの一覧（設計判断 122）。年齢・居住地で絞れる。写真は小さくぼかしたもの（data URL）だけ。
       * state が ready でないときは、items は空（さがすに出ていない・お休み中・準備中など）
       */
      list: (query: DiscoverQuery = {}): Promise<DiscoverResponse> => {
        const params = new URLSearchParams();
        for (const [key, value] of Object.entries(query)) {
          if (value !== undefined && value !== null) params.set(key, String(value));
        }
        const search = params.toString();
        return request("GET", `/api/discover${search ? `?${search}` : ""}`, discoverResponseSchema);
      },
      /**
       * ログインボーナスを受け取る（設計判断 123）。ホームとさがすを開いたときに呼ぶ。その日に初めて呼んだときだけ、
       * さがすで選べる人数が1人分たまる（上限まで。さがすを使えない人には付かない）
       */
      claimBonus: (): Promise<DiscoverBonusResponse> =>
        request("POST", "/api/discover/bonus", discoverBonusResponseSchema),
      /** お相手を選ぶ（今夜の日次バッチで AI が話す。1日に選べる人数まで。選ばれた人には知らせない） */
      pick: (body: PickRequest): Promise<PickResponse> =>
        request("POST", "/api/picks", pickResponseSchema, body),
      /** 自分が選んだお相手（新しい順）と、AI が話したかどうか */
      picks: (): Promise<PicksResponse> => request("GET", "/api/picks", picksResponseSchema),
      /**
       * さがすで非表示にする（設計判断 182）。自分の一覧に出さないだけで、相手の一覧と毎晩のAIマッチングは変えない。
       * 相手には知らせない
       */
      hide: (body: DiscoverHideRequest): Promise<OkResponse> =>
        request("POST", "/api/discover/hidden", okResponseSchema, body),
      /** 非表示にした人を、表示に戻す */
      unhide: (userId: string): Promise<OkResponse> =>
        request("DELETE", `/api/discover/hidden/${encodeURIComponent(userId)}`, okResponseSchema),
      /** 自分が非表示にした人（新しい順に200人まで） */
      hidden: (): Promise<BlockListResponse> =>
        request("GET", "/api/discover/hidden", blockListResponseSchema),
    },

    /** AIマッチングしたお相手への回答（いいね／見送る と、本人らしさの5段階評価） */
    respondToProposal: (
      proposalId: string,
      body: ProposalRespondRequest,
    ): Promise<ProposalRespondResponse> =>
      request(
        "POST",
        `/api/proposals/${encodeURIComponent(proposalId)}/respond`,
        proposalRespondResponseSchema,
        body,
      ),

    /**
     * AIとの会話（設計判断 190）：自分宛ての提案のお相手の AI に、返事をする前に質問する。
     * 会話はお相手が読める（話す画面で先に伝える）。運営が止めているときは get の talk.enabled が false
     */
    aiChat: {
      /** 話せるか・今日の回数・これまでの質問と返事と、お相手が自分の AI と話した会話 */
      get: (proposalId: string): Promise<AiChatResponse> =>
        request(
          "GET",
          `/api/proposals/${encodeURIComponent(proposalId)}/ai-chat`,
          aiChatResponseSchema,
        ),
      /** 質問を送り、お相手の AI の返事を受け取る（返事を作るのに数秒かかる） */
      send: (proposalId: string, body: AiChatQuestionRequest): Promise<AiChatSendResponse> =>
        request(
          "POST",
          `/api/proposals/${encodeURIComponent(proposalId)}/ai-chat`,
          aiChatSendResponseSchema,
          body,
        ),
      /** 「楽しかった」を付ける・外す（返事が1つ以上ある会話だけ） */
      setEnjoyed: (
        proposalId: string,
        body: AiChatEnjoyedRequest,
      ): Promise<AiChatEnjoyedResponse> =>
        request(
          "PUT",
          `/api/proposals/${encodeURIComponent(proposalId)}/ai-chat/enjoyed`,
          aiChatEnjoyedResponseSchema,
          body,
        ),
    },

    /** 通報（同時にブロックもできる） */
    report: (body: ReportRequest): Promise<OkResponse> =>
      request("POST", "/api/reports", okResponseSchema, body),

    /** AI が作った内容（AIどうしの会話・サンプル会話・あなたのAIの設定）を報告する */
    reportAiContent: (body: AiReportRequest): Promise<OkResponse> =>
      request("POST", "/api/ai-reports", okResponseSchema, body),

    /** ブロック（マッチを終了し、以後ペアにしない。お互いのさがすにも出なくなる） */
    block: (body: BlockRequest): Promise<OkResponse> =>
      request("POST", "/api/blocks", okResponseSchema, body),

    /** 自分がブロックした人（新しい順に200人まで。設計判断 182） */
    blocks: (): Promise<BlockListResponse> =>
      request("GET", "/api/blocks", blockListResponseSchema),

    /** ブロックを解除する（終えた本マッチングと、期限切れにした提案は戻らない。相手には知らせない） */
    unblock: (userId: string): Promise<OkResponse> =>
      request("DELETE", `/api/blocks/${encodeURIComponent(userId)}`, okResponseSchema),

    /**
     * 知り合いを避ける（設計判断 207）。会社・団体と学校の名前を登録すると、同じ名前を登録した人とは、次の夜から
     * お相手にならない。名前は符号にして残すので、一覧は種類と登録した日だけ
     */
    acquaintances: {
      /** 登録した名前の一覧（古い順）と、登録できる数 */
      list: (): Promise<AcquaintanceListResponse> =>
        request("GET", "/api/acquaintances", acquaintanceListResponseSchema),
      /** 名前を登録する（同じ名前を登録した人がいるかどうかは返さない） */
      add: (body: AcquaintanceRequest): Promise<AcquaintanceCreateResponse> =>
        request("POST", "/api/acquaintances", acquaintanceCreateResponseSchema, body),
      /** 登録を消す */
      remove: (id: string): Promise<OkResponse> =>
        request("DELETE", `/api/acquaintances/${encodeURIComponent(id)}`, okResponseSchema),
    },

    /** 自分のAIの発言が「私らしくない」とき、「こう言ってほしい」を1行残す（設計判断 251） */
    voiceRequests: {
      add: (body: VoiceRequest): Promise<OkResponse> =>
        request("POST", "/api/voice-requests", okResponseSchema, body),
      remove: (id: string): Promise<OkResponse> =>
        request("DELETE", `/api/voice-requests/${encodeURIComponent(id)}`, okResponseSchema),
    },

    /** 本マッチングを終える（お互いにメッセージを送れなくなる。理由は聞かず、運営にも知らせない） */
    endMatch: (matchId: string): Promise<OkResponse> =>
      request("POST", `/api/matches/${encodeURIComponent(matchId)}/end`, okResponseSchema, {}),

    /**
     * 送れたメッセージを、お相手の端末へすぐプッシュ通知で知らせる（設計判断 178）。送れた直後に呼ぶ。
     * 知らせたかどうかは返らない。失敗しても、15分読まれなければ10分ごとのジョブが知らせる
     */
    notifyMessage: (messageId: string): Promise<OkResponse> =>
      request(
        "POST",
        `/api/messages/${encodeURIComponent(messageId)}/notify`,
        okResponseSchema,
        {},
      ),

    billing: {
      /** 有料会員の申し込み（Stripe Checkout の URL を返す） */
      checkout: (body: BillingCheckoutRequest = {}): Promise<BillingSessionResponse> =>
        request("POST", "/api/billing/checkout", billingSessionResponseSchema, body),
      /** お支払い方法の変更・解約（Stripe のカスタマーポータルの URL を返す） */
      portal: (): Promise<BillingSessionResponse> =>
        request("POST", "/api/billing/portal", billingSessionResponseSchema, {}),
      /**
       * 決済サービスの顧客のメールアドレスを、本人の今のメールアドレスにそろえる
       * （Web でメールアドレスの変更を確かめたあと。設計判断 82・183）
       */
      syncEmail: (): Promise<OkResponse> =>
        request("POST", "/api/billing/email", okResponseSchema, {}),
    },

    referrals: {
      /** 自分の招待コードと紹介の状況（コードがなければ作る） */
      me: (): Promise<ReferralSummary> =>
        request("GET", "/api/referrals/me", referralSummarySchema),
    },

    /** 問い合わせ */
    contact: (body: ContactRequest): Promise<OkResponse> =>
      request("POST", "/api/contact", okResponseSchema, body),

    /** アプリの端末の識別子を送る（不正な複数アカウントの検出。設計判断 100） */
    reportDevice: (body: DeviceReportRequest): Promise<OkResponse> =>
      request("POST", "/api/account/device", okResponseSchema, body),

    /** Google Play の定期購入を始めるときの、商品の ID と購入に付ける ID（アプリ。設計判断 106） */
    googlePlayAccount: (): Promise<GooglePlayAccountResponse> =>
      request("GET", "/api/billing/google-play/account", googlePlayAccountResponseSchema),

    /** Google Play で購入した後に、サーバーで確かめて有料会員にする */
    verifyGooglePlayPurchase: (
      body: GooglePlayPurchaseRequest,
    ): Promise<GooglePlayPurchaseResponse> =>
      request("POST", "/api/billing/google-play/purchases", googlePlayPurchaseResponseSchema, body),

    /** アプリのプッシュ通知の宛先を登録する（設計判断 102） */
    registerPushToken: (body: PushTokenRequest): Promise<OkResponse> =>
      request("POST", "/api/account/push-token", okResponseSchema, body),

    /** ログアウトするときに、この端末のプッシュ通知の宛先を消す */
    unregisterPushToken: (body: PushTokenDeleteRequest): Promise<OkResponse> =>
      request("DELETE", "/api/account/push-token", okResponseSchema, body),

    /** 退会（理由は任意。利用者と結び付けずに残す） */
    deleteAccount: (body: AccountDeleteRequest): Promise<OkResponse> =>
      request("POST", "/api/account/delete", okResponseSchema, body),

    /** 退会の手前の画面で選ばれたものを数える（利用者と結び付けない。設計判断 125） */
    recordWithdrawalChoice: (body: WithdrawalChoiceRequest): Promise<OkResponse> =>
      request("POST", "/api/account/withdrawal-choice", okResponseSchema, body),

    /** ご意見と、本マッチングのあとの一言（設計判断 94） */
    sendFeedback: (body: FeedbackRequest): Promise<OkResponse> =>
      request("POST", "/api/feedback", okResponseSchema, body),

    admin: {
      /** 止めた紹介の特典を渡すか取り消す（設計判断 100） */
      decideReferral: (
        inviteeId: string,
        body: AdminReferralDecisionRequest,
      ): Promise<OkResponse> =>
        request(
          "POST",
          `/api/admin/referrals/${encodeURIComponent(inviteeId)}`,
          okResponseSchema,
          body,
        ),
      reviewAgeVerification: (id: string, body: AdminReviewRequest): Promise<OkResponse> =>
        request(
          "POST",
          `/api/admin/age-verifications/${encodeURIComponent(id)}/review`,
          okResponseSchema,
          body,
        ),
      /** 年齢確認の却下が上限に届いた人を、もう一度出せるようにする（設計判断 177） */
      resetAgeRetry: (userId: string): Promise<OkResponse> =>
        request(
          "POST",
          `/api/admin/age-retries/${encodeURIComponent(userId)}/reset`,
          okResponseSchema,
        ),
      /** 運営による非表示（メッセージ・写真・表示名）。メッセージは元に戻せる */
      moderate: (body: AdminModerationRequest): Promise<OkResponse> =>
        request("POST", "/api/admin/moderation", okResponseSchema, body),
      reviewPhoto: (id: string, body: AdminReviewRequest): Promise<OkResponse> =>
        request(
          "POST",
          `/api/admin/photos/${encodeURIComponent(id)}/review`,
          okResponseSchema,
          body,
        ),
      updateAreas: (body: AdminAreasRequest): Promise<AdminAreasResponse> =>
        request("PUT", "/api/admin/areas", adminAreasResponseSchema, body),
      /** サービスの段階（事前登録・β版・正式公開）を切り替える */
      updatePhase: (body: AdminPhaseRequest): Promise<AdminPhaseResponse> =>
        request("PUT", "/api/admin/phase", adminPhaseResponseSchema, body),
      /** 事前登録の間の挙動テストを入り切りする（設計判断 141） */
      updateTestMatching: (body: AdminTestMatchingRequest): Promise<OkResponse> =>
        request("PUT", "/api/admin/test-matching", okResponseSchema, body),
      /** 挙動テストのテスト用アカウントを、メールアドレスで指定する */
      addTester: (body: AdminTesterRequest): Promise<OkResponse> =>
        request("POST", "/api/admin/test-matching/testers", okResponseSchema, body),
      /** テスト用アカウントの指定を外す */
      removeTester: (userId: string): Promise<OkResponse> =>
        request(
          "DELETE",
          `/api/admin/test-matching/testers/${encodeURIComponent(userId)}`,
          okResponseSchema,
        ),
      resolveReport: (id: string, body: AdminReportResolveRequest): Promise<OkResponse> =>
        request(
          "POST",
          `/api/admin/reports/${encodeURIComponent(id)}/resolve`,
          okResponseSchema,
          body,
        ),
      /** 注意が出たメッセージを確かめる（問題なし、または非表示にする） */
      reviewMessageCaution: (
        id: string,
        body: AdminMessageCautionReviewRequest,
      ): Promise<OkResponse> =>
        request(
          "POST",
          `/api/admin/message-cautions/${encodeURIComponent(id)}/review`,
          okResponseSchema,
          body,
        ),
      /** AI が作った内容の報告を、対応済みか問題なしにする */
      resolveAiReport: (id: string, body: AdminAiReportResolveRequest): Promise<OkResponse> =>
        request(
          "POST",
          `/api/admin/ai-reports/${encodeURIComponent(id)}/resolve`,
          okResponseSchema,
          body,
        ),
      /** 会話の不適切な内容（判定の AI が見つけたもの）の対応。必要なら発言した AI の本人を利用停止 */
      resolveConversationFlag: (
        id: string,
        body: AdminConversationFlagResolveRequest,
      ): Promise<OkResponse> =>
        request(
          "POST",
          `/api/admin/conversation-flags/${encodeURIComponent(id)}/resolve`,
          okResponseSchema,
          body,
        ),
      /** AIとの会話を使えるようにする・止める（設計判断 190） */
      setAiChatEnabled: (body: AdminAiChatSettingsRequest): Promise<OkResponse> =>
        request("PUT", "/api/admin/ai-chat", okResponseSchema, body),
      /** AIとの会話の確かめ（話す人の質問に見つかった内容）の対応 */
      resolveAiChatFlag: (id: string, body: AdminAiChatFlagResolveRequest): Promise<OkResponse> =>
        request(
          "POST",
          `/api/admin/ai-chat-flags/${encodeURIComponent(id)}/resolve`,
          okResponseSchema,
          body,
        ),
      /** 障害などのお知らせを出す（出していたお知らせは終わる） */
      postNotice: (body: AdminSiteNoticeRequest): Promise<AdminSiteNoticeResponse> =>
        request("POST", "/api/admin/notices", adminSiteNoticeResponseSchema, body),
      /** お知らせを終わりにする（画面に出なくなる） */
      endNotice: (id: string): Promise<OkResponse> =>
        request("POST", `/api/admin/notices/${encodeURIComponent(id)}/end`, okResponseSchema, {}),
      /** お知らせを、利用中・お休み中の全員にメールで知らせる（1回だけ） */
      emailNotice: (id: string): Promise<AdminSiteNoticeEmailResponse> =>
        request(
          "POST",
          `/api/admin/notices/${encodeURIComponent(id)}/email`,
          adminSiteNoticeEmailResponseSchema,
          {},
        ),
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
