import { ApiError } from "@sakini/api-client";
import { PATHS } from "@sakini/shared";
import { useRouter } from "expo-router";
import { AgentView, type GenerateResult, type PreviewResult } from "@/components/agent-view";
import { RegistrationFrame } from "@/components/registration-frame";
import { DailyAnswerList } from "@/components/daily-question";
import { VoiceRequestList } from "@/components/voice-request";
import { saveAnswer } from "@/lib/save-answer";
import { loadAgentData } from "@/lib/agent";
import { routeAfterStep } from "@/lib/onboarding";
import { useServices } from "@/lib/services";
import { useRegistrationScreen, type RegistrationContext } from "@/lib/use-registration";

async function loadAgent({ supabase, userId, state }: RegistrationContext) {
  return loadAgentData(supabase, userId, state);
}

/** あなたのAI（Web の /onboarding/agent と同じ）。作る・サンプル会話・作り直し */
export default function AgentScreen() {
  const router = useRouter();
  const { api } = useServices();
  const { result, reload } = useRegistrationScreen(PATHS.agent, loadAgent);

  async function generate(): Promise<GenerateResult> {
    try {
      const response = await api.generateAgent();
      return { ok: true, persona: response.persona, next: response.next };
    } catch (e) {
      return { ok: false, message: e instanceof ApiError ? e.message : "AIを作れませんでした。" };
    }
  }

  async function preview(): Promise<PreviewResult> {
    try {
      return { ok: true, preview: await api.previewAgent() };
    } catch (e) {
      return {
        ok: false,
        message: e instanceof ApiError ? e.message : "サンプル会話を作れませんでした。",
      };
    }
  }

  return (
    <RegistrationFrame result={result} onReload={() => void reload()}>
      {(data) => (
        <>
          <AgentView
            initialPersona={data.persona}
            avatarSeed={data.avatarSeed}
            onboarding={data.onboarding}
            ageVerified={data.ageVerified}
            onGenerate={generate}
            onPreview={preview}
            onStart={(next) => {
              const target = next ?? data.next;
              router.replace(target === PATHS.agent ? "/" : routeAfterStep(target));
            }}
            onOpenPromise={() => router.push("/ai-promise")}
            onEditQuestionnaire={() => router.push("/onboarding/profile")}
            onReportAi={async (request) => {
              await api.reportAiContent(request);
            }}
          />
          <VoiceRequestList
            items={data.voiceRequests}
            onRemove={async (id) => {
              await api.voiceRequests.remove(id);
            }}
          />
          <DailyAnswerList
            answers={data.daily}
            onSave={(id, value) => saveAnswer(api, id, value)}
          />
        </>
      )}
    </RegistrationFrame>
  );
}
