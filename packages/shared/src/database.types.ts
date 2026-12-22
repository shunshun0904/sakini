export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  public: {
    Tables: {
      account_signals: {
        Row: {
          first_seen_at: string;
          kind: string;
          last_seen_at: string;
          seen_count: number;
          signal_hash: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          first_seen_at?: string;
          kind: string;
          last_seen_at?: string;
          seen_count?: number;
          signal_hash: string;
          user_id: string;
        };
        Update: {
          first_seen_at?: string;
          kind?: string;
          last_seen_at?: string;
          seen_count?: number;
          signal_hash?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "account_signals_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      age_verification_checks: {
        Row: {
          attempts: number;
          checked_at: string;
          detected_pose: string | null;
          document_birth_date: string | null;
          document_issuer: string | null;
          document_name: string | null;
          face_similarity: number | null;
          face_threshold: number | null;
          model: string | null;
          outcome: string;
          reasons: string[];
          verification_id: string;
        };
        ComputedFields: never;
        Insert: {
          attempts?: number;
          checked_at?: string;
          detected_pose?: string | null;
          document_birth_date?: string | null;
          document_issuer?: string | null;
          document_name?: string | null;
          face_similarity?: number | null;
          face_threshold?: number | null;
          model?: string | null;
          outcome: string;
          reasons?: string[];
          verification_id: string;
        };
        Update: {
          attempts?: number;
          checked_at?: string;
          detected_pose?: string | null;
          document_birth_date?: string | null;
          document_issuer?: string | null;
          document_name?: string | null;
          face_similarity?: number | null;
          face_threshold?: number | null;
          model?: string | null;
          outcome?: string;
          reasons?: string[];
          verification_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "age_verification_checks_verification_id_fkey";
            columns: ["verification_id"];
            isOneToOne: true;
            referencedRelation: "age_verifications";
            referencedColumns: ["id"];
          },
        ];
      };
      age_verifications: {
        Row: {
          blocks_retry: boolean;
          created_at: string;
          document_type: Database["public"]["Enums"]["document_type"];
          family_name: string | null;
          given_name: string | null;
          id: string;
          image_deleted_at: string | null;
          reject_reason: string | null;
          reviewed_at: string | null;
          reviewed_by: string | null;
          selfie_path: string | null;
          selfie_pose: string | null;
          status: Database["public"]["Enums"]["review_status"];
          storage_path: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          blocks_retry?: boolean;
          created_at?: string;
          document_type: Database["public"]["Enums"]["document_type"];
          family_name?: string | null;
          given_name?: string | null;
          id?: string;
          image_deleted_at?: string | null;
          reject_reason?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          selfie_path?: string | null;
          selfie_pose?: string | null;
          status?: Database["public"]["Enums"]["review_status"];
          storage_path?: string | null;
          user_id: string;
        };
        Update: {
          blocks_retry?: boolean;
          created_at?: string;
          document_type?: Database["public"]["Enums"]["document_type"];
          family_name?: string | null;
          given_name?: string | null;
          id?: string;
          image_deleted_at?: string | null;
          reject_reason?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          selfie_path?: string | null;
          selfie_pose?: string | null;
          status?: Database["public"]["Enums"]["review_status"];
          storage_path?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "age_verifications_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      agent_judgments: {
        Row: {
          created_at: string;
          decision: Database["public"]["Enums"]["judgment_decision"];
          reasons: NonNullable<Json>;
          score: number;
          session_id: string;
          side: Database["public"]["Enums"]["session_side"];
          visible_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          decision: Database["public"]["Enums"]["judgment_decision"];
          reasons?: NonNullable<Json>;
          score: number;
          session_id: string;
          side: Database["public"]["Enums"]["session_side"];
          visible_at?: string;
        };
        Update: {
          created_at?: string;
          decision?: Database["public"]["Enums"]["judgment_decision"];
          reasons?: NonNullable<Json>;
          score?: number;
          session_id?: string;
          side?: Database["public"]["Enums"]["session_side"];
          visible_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "agent_judgments_session_id_fkey";
            columns: ["session_id"];
            isOneToOne: false;
            referencedRelation: "agent_sessions";
            referencedColumns: ["id"];
          },
        ];
      };
      agent_messages: {
        Row: {
          content: string;
          created_at: string;
          day: number;
          id: number;
          session_id: string;
          speaker: Database["public"]["Enums"]["session_side"];
          turn: number;
          visible_at: string | null;
        };
        ComputedFields: never;
        Insert: {
          content: string;
          created_at?: string;
          day?: number;
          id?: never;
          session_id: string;
          speaker: Database["public"]["Enums"]["session_side"];
          turn: number;
          visible_at?: string | null;
        };
        Update: {
          content?: string;
          created_at?: string;
          day?: number;
          id?: never;
          session_id?: string;
          speaker?: Database["public"]["Enums"]["session_side"];
          turn?: number;
          visible_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "agent_messages_session_id_fkey";
            columns: ["session_id"];
            isOneToOne: false;
            referencedRelation: "agent_sessions";
            referencedColumns: ["id"];
          },
        ];
      };
      agent_personas: {
        Row: {
          created_at: string;
          generator_name: string;
          generator_version: string;
          hard_constraints: NonNullable<Json>;
          id: string;
          is_active: boolean;
          persona_text: string;
          style: NonNullable<Json>;
          user_id: string;
          version: number;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          generator_name: string;
          generator_version: string;
          hard_constraints?: NonNullable<Json>;
          id?: string;
          is_active?: boolean;
          persona_text: string;
          style?: NonNullable<Json>;
          user_id: string;
          version: number;
        };
        Update: {
          created_at?: string;
          generator_name?: string;
          generator_version?: string;
          hard_constraints?: NonNullable<Json>;
          id?: string;
          is_active?: boolean;
          persona_text?: string;
          style?: NonNullable<Json>;
          user_id?: string;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "agent_personas_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      agent_sessions: {
        Row: {
          attempt: number;
          created_at: string;
          days_done: number;
          ended_reason: string | null;
          engine_name: string;
          engine_version: string;
          error: string | null;
          finished_at: string | null;
          id: string;
          last_talk_on: string | null;
          persona_a_id: string | null;
          persona_b_id: string | null;
          proposal_ttl_hours: number | null;
          run_date: string;
          started_at: string | null;
          status: Database["public"]["Enums"]["session_status"];
          talk_days: number;
          talk_started_on: string | null;
          token_usage: NonNullable<Json>;
          turns_per_day: number | null;
          user_a: string;
          user_b: string;
        };
        ComputedFields: never;
        Insert: {
          attempt?: number;
          created_at?: string;
          days_done?: number;
          ended_reason?: string | null;
          engine_name: string;
          engine_version: string;
          error?: string | null;
          finished_at?: string | null;
          id?: string;
          last_talk_on?: string | null;
          persona_a_id?: string | null;
          persona_b_id?: string | null;
          proposal_ttl_hours?: number | null;
          run_date?: string;
          started_at?: string | null;
          status?: Database["public"]["Enums"]["session_status"];
          talk_days?: number;
          talk_started_on?: string | null;
          token_usage?: NonNullable<Json>;
          turns_per_day?: number | null;
          user_a: string;
          user_b: string;
        };
        Update: {
          attempt?: number;
          created_at?: string;
          days_done?: number;
          ended_reason?: string | null;
          engine_name?: string;
          engine_version?: string;
          error?: string | null;
          finished_at?: string | null;
          id?: string;
          last_talk_on?: string | null;
          persona_a_id?: string | null;
          persona_b_id?: string | null;
          proposal_ttl_hours?: number | null;
          run_date?: string;
          started_at?: string | null;
          status?: Database["public"]["Enums"]["session_status"];
          talk_days?: number;
          talk_started_on?: string | null;
          token_usage?: NonNullable<Json>;
          turns_per_day?: number | null;
          user_a?: string;
          user_b?: string;
        };
        Relationships: [
          {
            foreignKeyName: "agent_sessions_persona_a_id_fkey";
            columns: ["persona_a_id"];
            isOneToOne: false;
            referencedRelation: "agent_personas";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "agent_sessions_persona_b_id_fkey";
            columns: ["persona_b_id"];
            isOneToOne: false;
            referencedRelation: "agent_personas";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "agent_sessions_user_a_fkey";
            columns: ["user_a"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "agent_sessions_user_b_fkey";
            columns: ["user_b"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      ai_chat_flags: {
        Row: {
          category: Database["public"]["Enums"]["conversation_flag_category"];
          created_at: string;
          excerpt: string;
          flagged_user_id: string;
          id: string;
          resolved_at: string | null;
          resolved_by: string | null;
          status: Database["public"]["Enums"]["report_status"];
          turn_id: number | null;
        };
        ComputedFields: never;
        Insert: {
          category: Database["public"]["Enums"]["conversation_flag_category"];
          created_at?: string;
          excerpt: string;
          flagged_user_id: string;
          id?: string;
          resolved_at?: string | null;
          resolved_by?: string | null;
          status?: Database["public"]["Enums"]["report_status"];
          turn_id?: number | null;
        };
        Update: {
          category?: Database["public"]["Enums"]["conversation_flag_category"];
          created_at?: string;
          excerpt?: string;
          flagged_user_id?: string;
          id?: string;
          resolved_at?: string | null;
          resolved_by?: string | null;
          status?: Database["public"]["Enums"]["report_status"];
          turn_id?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "ai_chat_flags_flagged_user_id_fkey";
            columns: ["flagged_user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "ai_chat_flags_turn_id_fkey";
            columns: ["turn_id"];
            isOneToOne: false;
            referencedRelation: "ai_chat_turns";
            referencedColumns: ["id"];
          },
        ];
      };
      ai_chat_turns: {
        Row: {
          answer: string | null;
          answered_at: string | null;
          chat_id: string;
          created_at: string;
          engine_name: string | null;
          engine_version: string | null;
          hidden_from_owner: boolean;
          id: number;
          question: string;
          token_usage: NonNullable<Json>;
        };
        ComputedFields: never;
        Insert: {
          answer?: string | null;
          answered_at?: string | null;
          chat_id: string;
          created_at?: string;
          engine_name?: string | null;
          engine_version?: string | null;
          hidden_from_owner?: boolean;
          id?: never;
          question: string;
          token_usage?: NonNullable<Json>;
        };
        Update: {
          answer?: string | null;
          answered_at?: string | null;
          chat_id?: string;
          created_at?: string;
          engine_name?: string | null;
          engine_version?: string | null;
          hidden_from_owner?: boolean;
          id?: never;
          question?: string;
          token_usage?: NonNullable<Json>;
        };
        Relationships: [
          {
            foreignKeyName: "ai_chat_turns_chat_id_fkey";
            columns: ["chat_id"];
            isOneToOne: false;
            referencedRelation: "ai_chats";
            referencedColumns: ["id"];
          },
        ];
      };
      ai_chats: {
        Row: {
          created_at: string;
          enjoyed_at: string | null;
          id: string;
          last_turn_at: string | null;
          owner_id: string;
          proposal_id: string;
          session_id: string;
          talker_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          enjoyed_at?: string | null;
          id?: string;
          last_turn_at?: string | null;
          owner_id: string;
          proposal_id: string;
          session_id: string;
          talker_id: string;
        };
        Update: {
          created_at?: string;
          enjoyed_at?: string | null;
          id?: string;
          last_turn_at?: string | null;
          owner_id?: string;
          proposal_id?: string;
          session_id?: string;
          talker_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ai_chats_owner_id_fkey";
            columns: ["owner_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "ai_chats_proposal_id_fkey";
            columns: ["proposal_id"];
            isOneToOne: true;
            referencedRelation: "proposals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ai_chats_session_id_fkey";
            columns: ["session_id"];
            isOneToOne: false;
            referencedRelation: "agent_sessions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ai_chats_talker_id_fkey";
            columns: ["talker_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      ai_content_reports: {
        Row: {
          ai_chat_turn_id: number | null;
          category: Database["public"]["Enums"]["ai_report_category"];
          created_at: string;
          detail: string | null;
          excerpt: string;
          id: string;
          reporter_id: string;
          resolved_at: string | null;
          resolved_by: string | null;
          session_id: string | null;
          source: Database["public"]["Enums"]["ai_report_source"];
          status: Database["public"]["Enums"]["report_status"];
          turn: number | null;
        };
        ComputedFields: never;
        Insert: {
          ai_chat_turn_id?: number | null;
          category: Database["public"]["Enums"]["ai_report_category"];
          created_at?: string;
          detail?: string | null;
          excerpt: string;
          id?: string;
          reporter_id: string;
          resolved_at?: string | null;
          resolved_by?: string | null;
          session_id?: string | null;
          source: Database["public"]["Enums"]["ai_report_source"];
          status?: Database["public"]["Enums"]["report_status"];
          turn?: number | null;
        };
        Update: {
          ai_chat_turn_id?: number | null;
          category?: Database["public"]["Enums"]["ai_report_category"];
          created_at?: string;
          detail?: string | null;
          excerpt?: string;
          id?: string;
          reporter_id?: string;
          resolved_at?: string | null;
          resolved_by?: string | null;
          session_id?: string | null;
          source?: Database["public"]["Enums"]["ai_report_source"];
          status?: Database["public"]["Enums"]["report_status"];
          turn?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "ai_content_reports_ai_chat_turn_id_fkey";
            columns: ["ai_chat_turn_id"];
            isOneToOne: false;
            referencedRelation: "ai_chat_turns";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ai_content_reports_reporter_id_fkey";
            columns: ["reporter_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "ai_content_reports_session_id_fkey";
            columns: ["session_id"];
            isOneToOne: false;
            referencedRelation: "agent_sessions";
            referencedColumns: ["id"];
          },
        ];
      };
      blocks: {
        Row: {
          blocked_id: string;
          blocker_id: string;
          created_at: string;
        };
        ComputedFields: never;
        Insert: {
          blocked_id: string;
          blocker_id: string;
          created_at?: string;
        };
        Update: {
          blocked_id?: string;
          blocker_id?: string;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "blocks_blocked_id_fkey";
            columns: ["blocked_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "blocks_blocker_id_fkey";
            columns: ["blocker_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      conversation_flags: {
        Row: {
          category: Database["public"]["Enums"]["conversation_flag_category"];
          created_at: string;
          excerpt: string;
          flagged_user_id: string;
          id: string;
          resolved_at: string | null;
          resolved_by: string | null;
          session_id: string;
          speaker: Database["public"]["Enums"]["session_side"];
          status: Database["public"]["Enums"]["report_status"];
        };
        ComputedFields: never;
        Insert: {
          category: Database["public"]["Enums"]["conversation_flag_category"];
          created_at?: string;
          excerpt: string;
          flagged_user_id: string;
          id?: string;
          resolved_at?: string | null;
          resolved_by?: string | null;
          session_id: string;
          speaker: Database["public"]["Enums"]["session_side"];
          status?: Database["public"]["Enums"]["report_status"];
        };
        Update: {
          category?: Database["public"]["Enums"]["conversation_flag_category"];
          created_at?: string;
          excerpt?: string;
          flagged_user_id?: string;
          id?: string;
          resolved_at?: string | null;
          resolved_by?: string | null;
          session_id?: string;
          speaker?: Database["public"]["Enums"]["session_side"];
          status?: Database["public"]["Enums"]["report_status"];
        };
        Relationships: [
          {
            foreignKeyName: "conversation_flags_flagged_user_id_fkey";
            columns: ["flagged_user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "conversation_flags_session_id_fkey";
            columns: ["session_id"];
            isOneToOne: false;
            referencedRelation: "agent_sessions";
            referencedColumns: ["id"];
          },
        ];
      };
      daily_counts: {
        Row: {
          active_users: number;
          day: string;
          paid_members: number;
          recorded_at: string;
        };
        ComputedFields: never;
        Insert: {
          active_users: number;
          day: string;
          paid_members: number;
          recorded_at?: string;
        };
        Update: {
          active_users?: number;
          day?: string;
          paid_members?: number;
          recorded_at?: string;
        };
        Relationships: [];
      };
      discover_bonuses: {
        Row: {
          balance: number;
          granted_on: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          balance?: number;
          granted_on: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          balance?: number;
          granted_on?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "discover_bonuses_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      discover_hides: {
        Row: {
          created_at: string;
          hidden_user_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          hidden_user_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          hidden_user_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "discover_hides_hidden_user_id_fkey";
            columns: ["hidden_user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "discover_hides_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      discover_lists: {
        Row: {
          candidate_ids: string[];
          computed_on: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          candidate_ids: string[];
          computed_on: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          candidate_ids?: string[];
          computed_on?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "discover_lists_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      feedback: {
        Row: {
          body: string | null;
          category: string | null;
          created_at: string;
          id: string;
          match_id: string | null;
          rating: number | null;
          reasons: string[];
          source: Database["public"]["Enums"]["feedback_source"];
          user_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          body?: string | null;
          category?: string | null;
          created_at?: string;
          id?: string;
          match_id?: string | null;
          rating?: number | null;
          reasons?: string[];
          source: Database["public"]["Enums"]["feedback_source"];
          user_id?: string | null;
        };
        Update: {
          body?: string | null;
          category?: string | null;
          created_at?: string;
          id?: string;
          match_id?: string | null;
          rating?: number | null;
          reasons?: string[];
          source?: Database["public"]["Enums"]["feedback_source"];
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "feedback_match_id_fkey";
            columns: ["match_id"];
            isOneToOne: false;
            referencedRelation: "matches";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "feedback_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      google_play_purchases: {
        Row: {
          acknowledged: boolean;
          auto_renewing: boolean;
          base_plan_id: string | null;
          created_at: string;
          expires_at: string | null;
          latest_order_id: string | null;
          linked_purchase_token: string | null;
          product_id: string;
          purchase_token: string;
          state: string;
          test_purchase: boolean;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          acknowledged?: boolean;
          auto_renewing?: boolean;
          base_plan_id?: string | null;
          created_at?: string;
          expires_at?: string | null;
          latest_order_id?: string | null;
          linked_purchase_token?: string | null;
          product_id: string;
          purchase_token: string;
          state: string;
          test_purchase?: boolean;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          acknowledged?: boolean;
          auto_renewing?: boolean;
          base_plan_id?: string | null;
          created_at?: string;
          expires_at?: string | null;
          latest_order_id?: string | null;
          linked_purchase_token?: string | null;
          product_id?: string;
          purchase_token?: string;
          state?: string;
          test_purchase?: boolean;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "google_play_purchases_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      hidden_messages: {
        Row: {
          hidden_at: string;
          hidden_by: string | null;
          message_id: string;
          original_body: string;
          reason: string;
        };
        ComputedFields: never;
        Insert: {
          hidden_at?: string;
          hidden_by?: string | null;
          message_id: string;
          original_body: string;
          reason: string;
        };
        Update: {
          hidden_at?: string;
          hidden_by?: string | null;
          message_id?: string;
          original_body?: string;
          reason?: string;
        };
        Relationships: [
          {
            foreignKeyName: "hidden_messages_message_id_fkey";
            columns: ["message_id"];
            isOneToOne: true;
            referencedRelation: "messages";
            referencedColumns: ["id"];
          },
        ];
      };
      matches: {
        Row: {
          a_last_read_at: string | null;
          a_notified_at: string | null;
          b_last_read_at: string | null;
          b_notified_at: string | null;
          closed_at: string | null;
          created_at: string;
          id: string;
          session_id: string;
          status: Database["public"]["Enums"]["match_status"];
          user_a: string;
          user_b: string;
        };
        ComputedFields: never;
        Insert: {
          a_last_read_at?: string | null;
          a_notified_at?: string | null;
          b_last_read_at?: string | null;
          b_notified_at?: string | null;
          closed_at?: string | null;
          created_at?: string;
          id?: string;
          session_id: string;
          status?: Database["public"]["Enums"]["match_status"];
          user_a: string;
          user_b: string;
        };
        Update: {
          a_last_read_at?: string | null;
          a_notified_at?: string | null;
          b_last_read_at?: string | null;
          b_notified_at?: string | null;
          closed_at?: string | null;
          created_at?: string;
          id?: string;
          session_id?: string;
          status?: Database["public"]["Enums"]["match_status"];
          user_a?: string;
          user_b?: string;
        };
        Relationships: [
          {
            foreignKeyName: "matches_session_id_fkey";
            columns: ["session_id"];
            isOneToOne: true;
            referencedRelation: "agent_sessions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "matches_user_a_fkey";
            columns: ["user_a"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "matches_user_b_fkey";
            columns: ["user_b"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      message_caution_reviews: {
        Row: {
          decision: string;
          message_id: string;
          reviewed_at: string;
          reviewed_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          decision: string;
          message_id: string;
          reviewed_at?: string;
          reviewed_by?: string | null;
        };
        Update: {
          decision?: string;
          message_id?: string;
          reviewed_at?: string;
          reviewed_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "message_caution_reviews_message_id_fkey";
            columns: ["message_id"];
            isOneToOne: true;
            referencedRelation: "messages";
            referencedColumns: ["id"];
          },
        ];
      };
      messages: {
        Row: {
          body: string;
          caution: Database["public"]["Enums"]["message_caution"] | null;
          created_at: string;
          hidden_at: string | null;
          id: string;
          match_id: string;
          sender_id: string;
        };
        ComputedFields: never;
        Insert: {
          body: string;
          caution?: Database["public"]["Enums"]["message_caution"] | null;
          created_at?: string;
          hidden_at?: string | null;
          id?: string;
          match_id: string;
          sender_id: string;
        };
        Update: {
          body?: string;
          caution?: Database["public"]["Enums"]["message_caution"] | null;
          created_at?: string;
          hidden_at?: string | null;
          id?: string;
          match_id?: string;
          sender_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "messages_match_id_fkey";
            columns: ["match_id"];
            isOneToOne: false;
            referencedRelation: "matches";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "messages_sender_id_fkey";
            columns: ["sender_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      moderation_actions: {
        Row: {
          action: string;
          created_at: string;
          id: string;
          message_id: string | null;
          operator_id: string | null;
          photo_id: string | null;
          reason: string;
          report_id: string | null;
          target_user_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          created_at?: string;
          id?: string;
          message_id?: string | null;
          operator_id?: string | null;
          photo_id?: string | null;
          reason: string;
          report_id?: string | null;
          target_user_id?: string | null;
        };
        Update: {
          action?: string;
          created_at?: string;
          id?: string;
          message_id?: string | null;
          operator_id?: string | null;
          photo_id?: string | null;
          reason?: string;
          report_id?: string | null;
          target_user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "moderation_actions_report_id_fkey";
            columns: ["report_id"];
            isOneToOne: false;
            referencedRelation: "reports";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "moderation_actions_target_user_id_fkey";
            columns: ["target_user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      operator_audit_log: {
        Row: {
          action: string;
          created_at: string;
          detail: NonNullable<Json>;
          id: string;
          operator_id: string | null;
          target_id: string | null;
          target_type: string | null;
          target_user_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          created_at?: string;
          detail?: NonNullable<Json>;
          id?: string;
          operator_id?: string | null;
          target_id?: string | null;
          target_type?: string | null;
          target_user_id?: string | null;
        };
        Update: {
          action?: string;
          created_at?: string;
          detail?: NonNullable<Json>;
          id?: string;
          operator_id?: string | null;
          target_id?: string | null;
          target_type?: string | null;
          target_user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "operator_audit_log_target_user_id_fkey";
            columns: ["target_user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      ops_alerts: {
        Row: {
          kind: string;
          last_sent_at: string;
        };
        ComputedFields: never;
        Insert: {
          kind: string;
          last_sent_at: string;
        };
        Update: {
          kind?: string;
          last_sent_at?: string;
        };
        Relationships: [];
      };
      photo_previews: {
        Row: {
          created_at: string;
          data_url: string;
          photo_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          data_url: string;
          photo_id: string;
        };
        Update: {
          created_at?: string;
          data_url?: string;
          photo_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "photo_previews_photo_id_fkey";
            columns: ["photo_id"];
            isOneToOne: true;
            referencedRelation: "photos";
            referencedColumns: ["id"];
          },
        ];
      };
      photo_thumbnails: {
        Row: {
          created_at: string;
          data_url: string;
          photo_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          data_url: string;
          photo_id: string;
        };
        Update: {
          created_at?: string;
          data_url?: string;
          photo_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "photo_thumbnails_photo_id_fkey";
            columns: ["photo_id"];
            isOneToOne: true;
            referencedRelation: "photos";
            referencedColumns: ["id"];
          },
        ];
      };
      photos: {
        Row: {
          created_at: string;
          id: string;
          reject_reason: string | null;
          review_status: Database["public"]["Enums"]["review_status"];
          reviewed_at: string | null;
          reviewed_by: string | null;
          sort_order: number;
          storage_path: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          reject_reason?: string | null;
          review_status?: Database["public"]["Enums"]["review_status"];
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          sort_order?: number;
          storage_path: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          reject_reason?: string | null;
          review_status?: Database["public"]["Enums"]["review_status"];
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          sort_order?: number;
          storage_path?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "photos_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      picks: {
        Row: {
          created_at: string;
          id: string;
          picker_id: string;
          processed_at: string | null;
          session_id: string | null;
          status: Database["public"]["Enums"]["pick_status"];
          target_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          picker_id: string;
          processed_at?: string | null;
          session_id?: string | null;
          status?: Database["public"]["Enums"]["pick_status"];
          target_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          picker_id?: string;
          processed_at?: string | null;
          session_id?: string | null;
          status?: Database["public"]["Enums"]["pick_status"];
          target_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "picks_picker_id_fkey";
            columns: ["picker_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "picks_session_id_fkey";
            columns: ["session_id"];
            isOneToOne: false;
            referencedRelation: "agent_sessions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "picks_target_id_fkey";
            columns: ["target_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      plan_limits: {
        Row: {
          daily_bonus_picks: number;
          daily_picks: number;
          daily_sessions: number;
          max_bonus_picks: number;
          max_pending_proposals: number;
          max_turns: number;
          plan: string;
          proposal_ttl_hours: number;
          talk_days: number;
          turns_per_day: number;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          daily_bonus_picks?: number;
          daily_picks?: number;
          daily_sessions: number;
          max_bonus_picks?: number;
          max_pending_proposals?: number;
          max_turns: number;
          plan: string;
          proposal_ttl_hours: number;
          talk_days?: number;
          turns_per_day?: number;
          updated_at?: string;
        };
        Update: {
          daily_bonus_picks?: number;
          daily_picks?: number;
          daily_sessions?: number;
          max_bonus_picks?: number;
          max_pending_proposals?: number;
          max_turns?: number;
          plan?: string;
          proposal_ttl_hours?: number;
          talk_days?: number;
          turns_per_day?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      profiles: {
        Row: {
          age_retry_reset_at: string | null;
          age_verified_at: string | null;
          ai_chat_open: boolean;
          answers_updated_at: string | null;
          auto_matching: boolean;
          birth_date: string | null;
          consented_at: string | null;
          created_at: string;
          deleted_at: string | null;
          discoverable: boolean;
          display_name: string | null;
          email_notifications: boolean;
          gender: Database["public"]["Enums"]["gender"] | null;
          last_active_at: string;
          plan: string;
          prefecture: string | null;
          push_notifications: boolean;
          questionnaire_completed_at: string | null;
          research_participation: boolean;
          research_participation_changed_at: string | null;
          reverification_requested_at: string | null;
          seeking_gender: Database["public"]["Enums"]["gender"] | null;
          status: Database["public"]["Enums"]["profile_status"];
          terms_version: string | null;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          age_retry_reset_at?: string | null;
          age_verified_at?: string | null;
          ai_chat_open?: boolean;
          answers_updated_at?: string | null;
          auto_matching?: boolean;
          birth_date?: string | null;
          consented_at?: string | null;
          created_at?: string;
          deleted_at?: string | null;
          discoverable?: boolean;
          display_name?: string | null;
          email_notifications?: boolean;
          gender?: Database["public"]["Enums"]["gender"] | null;
          last_active_at?: string;
          plan?: string;
          prefecture?: string | null;
          push_notifications?: boolean;
          questionnaire_completed_at?: string | null;
          research_participation?: boolean;
          research_participation_changed_at?: string | null;
          reverification_requested_at?: string | null;
          seeking_gender?: Database["public"]["Enums"]["gender"] | null;
          status?: Database["public"]["Enums"]["profile_status"];
          terms_version?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          age_retry_reset_at?: string | null;
          age_verified_at?: string | null;
          ai_chat_open?: boolean;
          answers_updated_at?: string | null;
          auto_matching?: boolean;
          birth_date?: string | null;
          consented_at?: string | null;
          created_at?: string;
          deleted_at?: string | null;
          discoverable?: boolean;
          display_name?: string | null;
          email_notifications?: boolean;
          gender?: Database["public"]["Enums"]["gender"] | null;
          last_active_at?: string;
          plan?: string;
          prefecture?: string | null;
          push_notifications?: boolean;
          questionnaire_completed_at?: string | null;
          research_participation?: boolean;
          research_participation_changed_at?: string | null;
          reverification_requested_at?: string | null;
          seeking_gender?: Database["public"]["Enums"]["gender"] | null;
          status?: Database["public"]["Enums"]["profile_status"];
          terms_version?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "profiles_plan_fkey";
            columns: ["plan"];
            isOneToOne: false;
            referencedRelation: "plan_limits";
            referencedColumns: ["plan"];
          },
        ];
      };
      proposals: {
        Row: {
          compatibility: number | null;
          counterpart_id: string;
          created_at: string;
          distance_band: Database["public"]["Enums"]["distance_band"] | null;
          ended_notified_at: string | null;
          expires_at: string;
          id: string;
          likeness_rating: number | null;
          likes_from: string | null;
          opened_notified_at: string | null;
          opens_at: string | null;
          responded_at: string | null;
          session_id: string;
          status: Database["public"]["Enums"]["proposal_status"];
          talk_ends_at: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          compatibility?: number | null;
          counterpart_id: string;
          created_at?: string;
          distance_band?: Database["public"]["Enums"]["distance_band"] | null;
          ended_notified_at?: string | null;
          expires_at: string;
          id?: string;
          likeness_rating?: number | null;
          likes_from?: string | null;
          opened_notified_at?: string | null;
          opens_at?: string | null;
          responded_at?: string | null;
          session_id: string;
          status?: Database["public"]["Enums"]["proposal_status"];
          talk_ends_at?: string | null;
          user_id: string;
        };
        Update: {
          compatibility?: number | null;
          counterpart_id?: string;
          created_at?: string;
          distance_band?: Database["public"]["Enums"]["distance_band"] | null;
          ended_notified_at?: string | null;
          expires_at?: string;
          id?: string;
          likeness_rating?: number | null;
          likes_from?: string | null;
          opened_notified_at?: string | null;
          opens_at?: string | null;
          responded_at?: string | null;
          session_id?: string;
          status?: Database["public"]["Enums"]["proposal_status"];
          talk_ends_at?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "proposals_counterpart_id_fkey";
            columns: ["counterpart_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "proposals_session_id_fkey";
            columns: ["session_id"];
            isOneToOne: false;
            referencedRelation: "agent_sessions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "proposals_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      push_tokens: {
        Row: {
          created_at: string;
          last_seen_at: string;
          platform: string;
          token: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          last_seen_at?: string;
          platform: string;
          token: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          last_seen_at?: string;
          platform?: string;
          token?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "push_tokens_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      questionnaire_answers: {
        Row: {
          answer: NonNullable<Json>;
          question_id: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          answer: NonNullable<Json>;
          question_id: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          answer?: NonNullable<Json>;
          question_id?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "questionnaire_answers_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      referral_codes: {
        Row: {
          code: string;
          created_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          code: string;
          created_at?: string;
          user_id: string;
        };
        Update: {
          code?: string;
          created_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "referral_codes_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      referral_rewards: {
        Row: {
          ai_bonus_until: string | null;
          applied_at: string | null;
          checkout_session_id: string | null;
          created_at: string;
          id: string;
          invitee_id: string;
          kind: string;
          reserved_at: string | null;
          role: string;
          status: string;
          store_reference: string | null;
          stripe_reference: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          ai_bonus_until?: string | null;
          applied_at?: string | null;
          checkout_session_id?: string | null;
          created_at?: string;
          id?: string;
          invitee_id: string;
          kind: string;
          reserved_at?: string | null;
          role: string;
          status?: string;
          store_reference?: string | null;
          stripe_reference?: string | null;
          user_id: string;
        };
        Update: {
          ai_bonus_until?: string | null;
          applied_at?: string | null;
          checkout_session_id?: string | null;
          created_at?: string;
          id?: string;
          invitee_id?: string;
          kind?: string;
          reserved_at?: string | null;
          role?: string;
          status?: string;
          store_reference?: string | null;
          stripe_reference?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "referral_rewards_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      referrals: {
        Row: {
          created_at: string;
          held_at: string | null;
          held_reason: string | null;
          invitee_id: string;
          inviter_id: string;
          inviter_rewarded: boolean | null;
          qualified_at: string | null;
          status: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          held_at?: string | null;
          held_reason?: string | null;
          invitee_id: string;
          inviter_id: string;
          inviter_rewarded?: boolean | null;
          qualified_at?: string | null;
          status?: string;
        };
        Update: {
          created_at?: string;
          held_at?: string | null;
          held_reason?: string | null;
          invitee_id?: string;
          inviter_id?: string;
          inviter_rewarded?: boolean | null;
          qualified_at?: string | null;
          status?: string;
        };
        Relationships: [
          {
            foreignKeyName: "referrals_invitee_id_fkey";
            columns: ["invitee_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "referrals_inviter_id_fkey";
            columns: ["inviter_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      reports: {
        Row: {
          category: Database["public"]["Enums"]["report_category"];
          created_at: string;
          id: string;
          match_id: string | null;
          reason: string | null;
          reported_id: string;
          reporter_id: string;
          resolved_at: string | null;
          resolved_by: string | null;
          status: Database["public"]["Enums"]["report_status"];
        };
        ComputedFields: never;
        Insert: {
          category?: Database["public"]["Enums"]["report_category"];
          created_at?: string;
          id?: string;
          match_id?: string | null;
          reason?: string | null;
          reported_id: string;
          reporter_id: string;
          resolved_at?: string | null;
          resolved_by?: string | null;
          status?: Database["public"]["Enums"]["report_status"];
        };
        Update: {
          category?: Database["public"]["Enums"]["report_category"];
          created_at?: string;
          id?: string;
          match_id?: string | null;
          reason?: string | null;
          reported_id?: string;
          reporter_id?: string;
          resolved_at?: string | null;
          resolved_by?: string | null;
          status?: Database["public"]["Enums"]["report_status"];
        };
        Relationships: [
          {
            foreignKeyName: "reports_match_id_fkey";
            columns: ["match_id"];
            isOneToOne: false;
            referencedRelation: "matches";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reports_reported_id_fkey";
            columns: ["reported_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "reports_reporter_id_fkey";
            columns: ["reporter_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      review_accounts: {
        Row: {
          created_at: string;
          role: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          role: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          role?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "review_accounts_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      selfie_challenges: {
        Row: {
          issued_at: string;
          pose: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          issued_at?: string;
          pose: string;
          user_id: string;
        };
        Update: {
          issued_at?: string;
          pose?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "selfie_challenges_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      service_settings: {
        Row: {
          description: string | null;
          key: string;
          updated_at: string;
          updated_by: string | null;
          value: NonNullable<Json>;
        };
        ComputedFields: never;
        Insert: {
          description?: string | null;
          key: string;
          updated_at?: string;
          updated_by?: string | null;
          value: NonNullable<Json>;
        };
        Update: {
          description?: string | null;
          key?: string;
          updated_at?: string;
          updated_by?: string | null;
          value?: NonNullable<Json>;
        };
        Relationships: [];
      };
      signup_attributions: {
        Row: {
          activated_at: string | null;
          campaign: string | null;
          id: string;
          landed_at: string | null;
          medium: string | null;
          paid_at: string | null;
          platform: string;
          registered_at: string;
          source: string;
          user_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          activated_at?: string | null;
          campaign?: string | null;
          id?: string;
          landed_at?: string | null;
          medium?: string | null;
          paid_at?: string | null;
          platform: string;
          registered_at?: string;
          source: string;
          user_id?: string | null;
        };
        Update: {
          activated_at?: string | null;
          campaign?: string | null;
          id?: string;
          landed_at?: string | null;
          medium?: string | null;
          paid_at?: string | null;
          platform?: string;
          registered_at?: string;
          source?: string;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "signup_attributions_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      site_notices: {
        Row: {
          body: string;
          created_at: string;
          created_by: string | null;
          emailed_at: string | null;
          emailed_by: string | null;
          emailed_count: number | null;
          ended_at: string | null;
          ended_by: string | null;
          id: string;
          title: string;
        };
        ComputedFields: never;
        Insert: {
          body: string;
          created_at?: string;
          created_by?: string | null;
          emailed_at?: string | null;
          emailed_by?: string | null;
          emailed_count?: number | null;
          ended_at?: string | null;
          ended_by?: string | null;
          id?: string;
          title: string;
        };
        Update: {
          body?: string;
          created_at?: string;
          created_by?: string | null;
          emailed_at?: string | null;
          emailed_by?: string | null;
          emailed_count?: number | null;
          ended_at?: string | null;
          ended_by?: string | null;
          id?: string;
          title?: string;
        };
        Relationships: [];
      };
      store_accounts: {
        Row: {
          created_at: string;
          google_play_account_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          google_play_account_id?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          google_play_account_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "store_accounts_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      subscriptions: {
        Row: {
          cancel_at_period_end: boolean;
          created_at: string;
          current_period_end: string | null;
          customer_id: string | null;
          plan_months: number | null;
          provider: string;
          renewal_reminded_for: string | null;
          status: string;
          subscription_id: string | null;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          cancel_at_period_end?: boolean;
          created_at?: string;
          current_period_end?: string | null;
          customer_id?: string | null;
          plan_months?: number | null;
          provider?: string;
          renewal_reminded_for?: string | null;
          status: string;
          subscription_id?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          cancel_at_period_end?: boolean;
          created_at?: string;
          current_period_end?: string | null;
          customer_id?: string | null;
          plan_months?: number | null;
          provider?: string;
          renewal_reminded_for?: string | null;
          status?: string;
          subscription_id?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "subscriptions_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      user_locations: {
        Row: {
          cell_lat: number;
          cell_lng: number;
          consented_at: string;
          max_distance_km: number | null;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          cell_lat: number;
          cell_lng: number;
          consented_at?: string;
          max_distance_km?: number | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          cell_lat?: number;
          cell_lng?: number;
          consented_at?: string;
          max_distance_km?: number | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "user_locations_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      voice_requests: {
        Row: {
          created_at: string;
          id: string;
          request: string;
          session_id: string | null;
          turn: number;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          request: string;
          session_id?: string | null;
          turn: number;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          request?: string;
          session_id?: string | null;
          turn?: number;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "voice_requests_session_id_fkey";
            columns: ["session_id"];
            isOneToOne: false;
            referencedRelation: "agent_sessions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "voice_requests_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      withdrawal_choices: {
        Row: {
          choice: string;
          created_at: string;
          id: string;
        };
        ComputedFields: never;
        Insert: {
          choice: string;
          created_at?: string;
          id?: string;
        };
        Update: {
          choice?: string;
          created_at?: string;
          id?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      add_acquaintance_key: { Args: { p_key: string; p_kind: string }; Returns: string };
      add_voice_request: {
        Args: { p_request: string; p_session_id: string; p_turn: number };
        Returns: string;
      };
      admin_age_check_summary: {
        Args: { p_since?: string };
        Returns: {
          decision: string;
          item_count: number;
          outcome: string;
        }[];
      };
      admin_ai_popularity: {
        Args: { p_days?: number; p_now?: string };
        Returns: {
          ai_decided: number;
          ai_enjoyed: number;
          ai_liked: number;
          ai_talkers: number;
          display_name: string;
          likeness_avg: number;
          matches: number;
          matches_continued: number;
          picked: number;
          received_decided: number;
          received_liked: number;
          user_id: string;
        }[];
      };
      admin_cancel_referral: { Args: { p_invitee: string }; Returns: boolean };
      admin_judgment_bias: {
        Args: { p_days?: number; p_now?: string };
        Returns: {
          age_band: string;
          gender: string;
          judged: number;
          judged_ok: number;
          members: number;
          prefecture: string;
          proposals: number;
          score_sum: number;
        }[];
      };
      admin_llm_usage_by_kind: {
        Args: { p_days?: number; p_now?: string };
        Returns: {
          cache_read_tokens: number;
          cache_write_tokens: number;
          input_tokens: number;
          kind: string;
          llm_calls: number;
          output_tokens: number;
          sessions: number;
        }[];
      };
      admin_metrics: {
        Args: { p_now?: string };
        Returns: {
          area_registered: number;
          area_verified: number;
          cache_read_tokens_month: number;
          cache_write_tokens_month: number;
          input_tokens_month: number;
          matches_round_trip: number;
          matches_week: number;
          output_tokens_month: number;
          proposals_accepted: number;
          proposals_decided: number;
          proposals_week: number;
          verified_users: number;
        }[];
      };
      admin_rate_limit_denials: {
        Args: { p_days?: number };
        Returns: {
          name: string;
          user_days: number;
          users: number;
        }[];
      };
      admin_release_referral: { Args: { p_invitee: string }; Returns: string };
      admin_shared_signals: {
        Args: { p_days?: number };
        Returns: {
          group_key: string;
          kind: string;
          last_seen_at: string;
          user_ids: string[];
          users: number;
        }[];
      };
      admin_signup_attributions: {
        Args: { p_since?: string };
        Returns: {
          activated: number;
          campaign: string;
          medium: string;
          paid: number;
          platform: string;
          registered: number;
          source: string;
        }[];
      };
      admin_signup_totals: {
        Args: { p_since?: string };
        Returns: {
          attributed: number;
          registered: number;
        }[];
      };
      admin_weekly_trends: {
        Args: { p_now?: string; p_weeks?: number };
        Returns: {
          age_verified: number;
          ai_matches: number;
          matches: number;
          matches_messaged: number;
          new_paid: number;
          paid_members: number;
          registered: number;
          week_start: string;
        }[];
      };
      age_checks_due: {
        Args: { p_limit?: number; p_max_attempts?: number; p_now?: string; p_retry_after?: string };
        Returns: {
          declared_birth_date: string;
          document_type: Database["public"]["Enums"]["document_type"];
          selfie_path: string;
          selfie_pose: string;
          storage_path: string;
          user_id: string;
          verification_id: string;
        }[];
      };
      age_verification_face_checks: {
        Args: { p_verification_ids: string[] };
        Returns: {
          face_found: boolean;
          indexed_at: string;
          matched_status: string;
          matched_user_id: string;
          similarity: number;
          verification_id: string;
        }[];
      };
      age_verification_name_matches: {
        Args: { p_name_keys: string[]; p_verification_ids: string[] };
        Returns: {
          matched_status: string;
          matched_user_id: string;
          verification_id: string;
        }[];
      };
      age_verification_retries: {
        Args: { p_user_ids: string[] };
        Returns: {
          blocked: boolean;
          max_rejections: number;
          rejections: number;
          user_id: string;
        }[];
      };
      age_verification_retry: {
        Args: Record<PropertyKey, never>;
        Returns: {
          blocked: boolean;
          max_rejections: number;
          rejections: number;
        }[];
      };
      ai_chat_context: { Args: { p_turn_id: number }; Returns: Json };
      ai_chat_enabled: { Args: Record<PropertyKey, never>; Returns: boolean };
      ai_chat_status: {
        Args: { p_proposal_id: string };
        Returns: {
          available: boolean;
          chat_id: string;
          enabled: boolean;
          enjoyed: boolean;
          people_per_day: number;
          people_today: number;
          turns_per_day: number;
          turns_today: number;
        }[];
      };
      answer_ai_chat_turn: {
        Args: {
          p_answer: string;
          p_concerns: Json;
          p_engine_name?: string;
          p_engine_version?: string;
          p_token_usage: Json;
          p_turn_id: number;
        };
        Returns: boolean;
      };
      app_requirements: {
        Args: Record<PropertyKey, never>;
        Returns: {
          min_app_version: string;
        }[];
      };
      batch_daily_summary: {
        Args: { p_days?: number };
        Returns: {
          cache_read_tokens: number;
          cache_write_tokens: number;
          done: number;
          failed: number;
          input_tokens: number;
          matches: number;
          output_tokens: number;
          proposal_pairs: number;
          queued: number;
          run_date: string;
          running: number;
          total_tokens: number;
        }[];
      };
      begin_ai_chat_turn: {
        Args: { p_proposal_id: string; p_question: string };
        Returns: {
          chat_id: string;
          people_per_day: number;
          people_today: number;
          turn_id: number;
          turns_per_day: number;
          turns_today: number;
        }[];
      };
      block_user: { Args: { p_blocked_id: string }; Returns: undefined };
      can_message: { Args: Record<PropertyKey, never>; Returns: boolean };
      cancel_my_ai_chat_turn: { Args: { p_turn_id: number }; Returns: undefined };
      claim_discover_bonus: {
        Args: Record<PropertyKey, never>;
        Returns: {
          bonus_picks: number;
          granted: boolean;
          max_bonus_picks: number;
        }[];
      };
      claim_identity_faces: {
        Args: { p_limit?: number; p_max_attempts?: number; p_now?: string; p_retry_after?: string };
        Returns: {
          selfie_path: string;
          verification_id: string;
        }[];
      };
      claim_message_notifications: {
        Args: { p_delay?: string; p_include_push?: boolean; p_limit?: number };
        Returns: {
          counterpart_name: string;
          email: string;
          email_enabled: boolean;
          match_id: string;
          notified_at: string;
          push_tokens: string[];
          recipient_id: string;
          recipient_name: string;
          unread_count: number;
        }[];
      };
      claim_message_push: {
        Args: { p_message_id: string; p_sender_id: string };
        Returns: {
          counterpart_name: string;
          match_id: string;
          push_tokens: string[];
          pushed_at: string;
          recipient_id: string;
          unread_count: number;
        }[];
      };
      claim_ops_alerts: {
        Args: { p_now?: string };
        Returns: {
          age_count: number;
          item_count: number;
          kind: string;
          notified_at: string;
          oldest_at: string;
          photo_count: number;
          threshold: number;
          window_hours: number;
        }[];
      };
      claim_referral: { Args: { p_code: string }; Returns: string };
      claim_reminders: {
        Args: { p_include_push?: boolean; p_limit?: number; p_now?: string };
        Returns: {
          due_at: string;
          email: string;
          email_enabled: boolean;
          kind: string;
          notified_at: string;
          push_tokens: string[];
          recipient_id: string;
          recipient_name: string;
          refs: string[];
          step: string;
        }[];
      };
      claim_renewal_reminders: {
        Args: { p_limit?: number; p_within_days?: number };
        Returns: {
          current_period_end: string;
          email: string;
          plan_months: number;
          provider: string;
          user_id: string;
        }[];
      };
      claim_talk_notifications: {
        Args: { p_include_push?: boolean; p_limit?: number };
        Returns: {
          counterpart_name: string;
          email: string;
          email_enabled: boolean;
          expires_at: string;
          kind: string;
          likes_from: string;
          notified_at: string;
          proposal_id: string;
          push_tokens: string[];
          recipient_id: string;
          recipient_name: string;
        }[];
      };
      claim_talk_progress_pushes: {
        Args: { p_limit?: number };
        Returns: {
          counterpart_name: string;
          day: string;
          proposal_id: string;
          push_tokens: string[];
          pushed_at: string;
          recipient_id: string;
          talks: number;
        }[];
      };
      cleanup_test_agents: { Args: Record<PropertyKey, never>; Returns: number };
      complete_agent_session: {
        Args: {
          p_create_proposals: boolean;
          p_judgments: Json;
          p_messages: Json;
          p_session_id: string;
          p_token_usage: Json;
          p_ttl_hours: number;
        };
        Returns: {
          counterpart_id: string;
          proposal_id: string;
          user_id: string;
        }[];
      };
      consume_my_rate_limit: { Args: { p_name: string }; Returns: boolean };
      consume_rate_limit: {
        Args: { p_key: string; p_limit: number; p_window_seconds: number };
        Returns: boolean;
      };
      create_agent_sessions: { Args: { p_rows: Json }; Returns: number };
      create_persona_version: {
        Args: {
          p_generator_name: string;
          p_generator_version: string;
          p_hard_constraints: Json;
          p_persona_text: string;
          p_style: Json;
          p_user_id: string;
        };
        Returns: {
          created_at: string;
          generator_name: string;
          generator_version: string;
          hard_constraints: NonNullable<Json>;
          id: string;
          is_active: boolean;
          persona_text: string;
          style: NonNullable<Json>;
          user_id: string;
          version: number;
        };
        SetofOptions: {
          from: "*";
          to: "agent_personas";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      create_pick: {
        Args: { p_target_id: string };
        Returns: {
          bonus_picks: number;
          pick_id: string;
          picks_left: number;
        }[];
      };
      create_test_agent: { Args: { p_limit?: number }; Returns: string };
      current_site_notice: {
        Args: Record<PropertyKey, never>;
        Returns: {
          body: string;
          created_at: string;
          id: string;
          title: string;
        }[];
      };
      delete_acquaintance_key: { Args: { p_id: string }; Returns: boolean };
      delete_push_tokens: { Args: { p_tokens: string[] }; Returns: number };
      detect_message_caution: {
        Args: { p_body: string };
        Returns: Database["public"]["Enums"]["message_caution"];
      };
      discard_ai_chat_turn: {
        Args: { p_token_usage?: Json; p_turn_id: number };
        Returns: undefined;
      };
      discover_member: { Args: { p_user_id: string }; Returns: boolean };
      discover_shows: { Args: { p_target_id: string }; Returns: boolean };
      discover_status: {
        Args: Record<PropertyKey, never>;
        Returns: {
          bonus_picks: number;
          daily_picks: number;
          eligible: boolean;
          listed: boolean;
          max_bonus_picks: number;
          picks_today: number;
          prepared: boolean;
          status: Database["public"]["Enums"]["profile_status"];
        }[];
      };
      discover_visible: {
        Args: { p_viewer: string };
        Returns: {
          list_position: number;
          user_id: string;
        }[];
      };
      distance_band_between: {
        Args: { p_a: string; p_b: string };
        Returns: Database["public"]["Enums"]["distance_band"];
      };
      distance_band_of: {
        Args: { p_km: number };
        Returns: Database["public"]["Enums"]["distance_band"];
      };
      end_match: { Args: { p_match_id: string }; Returns: undefined };
      end_talk: { Args: { p_reason: string; p_session_id: string }; Returns: boolean };
      expire_proposals: { Args: Record<PropertyKey, never>; Returns: number };
      find_user_id_by_email: { Args: { p_email: string }; Returns: string };
      finish_identity_face_deletions: { Args: { p_ids: number[] }; Returns: number };
      get_match_detail: {
        Args: { p_match_id: string };
        Returns: {
          counterpart_id: string;
          counterpart_name: string;
          created_at: string;
          match_id: string;
          session_id: string;
          status: Database["public"]["Enums"]["match_status"];
        }[];
      };
      get_proposal_counterpart: {
        Args: { p_proposal_id: string };
        Returns: {
          age: number;
          counterpart_id: string;
          display_name: string;
          interests: string[];
          marriage_intent: string;
          my_side: Database["public"]["Enums"]["session_side"];
          persona_text: string;
          prefecture: string;
          priorities: string[];
          talk_days: number;
          talk_next_at: string;
        }[];
      };
      get_service_area_prefectures: { Args: Record<PropertyKey, never>; Returns: string[] };
      get_user_emails: {
        Args: { p_user_ids: string[] };
        Returns: {
          email: string;
          user_id: string;
        }[];
      };
      google_play_account_id: { Args: { p_user_id: string }; Returns: string };
      google_play_plan_months: { Args: { p_base_plan_id: string }; Returns: number };
      has_recent_login: { Args: Record<PropertyKey, never>; Returns: boolean };
      hidden_message_body: { Args: Record<PropertyKey, never>; Returns: string };
      hide_discover_user: { Args: { p_target_id: string }; Returns: undefined };
      identity_face_deletions_due: {
        Args: { p_limit?: number };
        Returns: {
          face_id: string;
          id: number;
          verification_id: string;
        }[];
      };
      is_operator: { Args: Record<PropertyKey, never>; Returns: boolean };
      issue_selfie_pose: { Args: Record<PropertyKey, never>; Returns: string };
      jst_day_start: { Args: Record<PropertyKey, never>; Returns: string };
      list_excluded_pairs: {
        Args: Record<PropertyKey, never>;
        Returns: {
          user_x: string;
          user_y: string;
        }[];
      };
      list_matching_candidates: {
        Args: Record<PropertyKey, never>;
        Returns: {
          auto_matching: boolean;
          birth_date: string;
          cell_lat: number;
          cell_lng: number;
          display_name: string;
          gender: Database["public"]["Enums"]["gender"];
          hard_constraints: Json;
          max_distance_km: number;
          pending_proposals: number;
          persona_id: string;
          persona_text: string;
          plan: string;
          prefecture: string;
          seeking_gender: Database["public"]["Enums"]["gender"];
          style: Json;
          user_id: string;
        }[];
      };
      list_my_acquaintance_keys: {
        Args: Record<PropertyKey, never>;
        Returns: {
          created_at: string;
          id: string;
          kind: string;
        }[];
      };
      list_my_blocks: {
        Args: Record<PropertyKey, never>;
        Returns: {
          blocked_at: string;
          display_name: string;
          user_id: string;
        }[];
      };
      list_my_discover_hides: {
        Args: Record<PropertyKey, never>;
        Returns: {
          display_name: string;
          hidden_at: string;
          user_id: string;
        }[];
      };
      list_my_matches: {
        Args: Record<PropertyKey, never>;
        Returns: {
          counterpart_id: string;
          counterpart_name: string;
          created_at: string;
          last_message: string;
          last_message_at: string;
          match_id: string;
          status: Database["public"]["Enums"]["match_status"];
          unread_count: number;
        }[];
      };
      list_my_picks: {
        Args: Record<PropertyKey, never>;
        Returns: {
          age: number;
          created_at: string;
          display_name: string;
          photo_preview: string;
          pick_id: string;
          prefecture: string;
          proposal_id: string;
          status: string;
          target_id: string;
        }[];
      };
      list_my_proposals: {
        Args: Record<PropertyKey, never>;
        Returns: {
          compatibility: number;
          counterpart_age: number;
          counterpart_id: string;
          counterpart_interests: string[];
          counterpart_name: string;
          counterpart_prefecture: string;
          created_at: string;
          distance_band: Database["public"]["Enums"]["distance_band"];
          expires_at: string;
          likes_from: string;
          match_id: string;
          match_status: Database["public"]["Enums"]["match_status"];
          my_reasons: Json;
          proposal_id: string;
          status: Database["public"]["Enums"]["proposal_status"];
          talk_day: number;
          talk_days: number;
          talk_ends_at: string;
          talk_next_at: string;
          talk_status: string;
        }[];
      };
      list_push_targets: {
        Args: { p_user_ids: string[] };
        Returns: {
          token: string;
          user_id: string;
        }[];
      };
      list_queued_picks: {
        Args: Record<PropertyKey, never>;
        Returns: {
          created_at: string;
          id: string;
          picker_id: string;
          target_discoverable: boolean;
          target_id: string;
        }[];
      };
      list_stale_personas: {
        Args: { p_limit?: number };
        Returns: {
          user_id: string;
        }[];
      };
      list_talks_to_continue: {
        Args: { p_limit?: number; p_run_date: string };
        Returns: {
          a: Json;
          attempt: number;
          b: Json;
          days_done: number;
          last_talk_on: string;
          session_id: string;
          talk_days: number;
          turns_per_day: number;
          user_a: string;
          user_b: string;
        }[];
      };
      list_test_agent_pending_proposals: {
        Args: Record<PropertyKey, never>;
        Returns: {
          proposal_id: string;
          user_id: string;
        }[];
      };
      list_test_matching_candidates: {
        Args: Record<PropertyKey, never>;
        Returns: {
          auto_matching: boolean;
          birth_date: string;
          cell_lat: number;
          cell_lng: number;
          display_name: string;
          gender: Database["public"]["Enums"]["gender"];
          hard_constraints: Json;
          max_distance_km: number;
          pending_proposals: number;
          persona_id: string;
          persona_text: string;
          plan: string;
          prefecture: string;
          seeking_gender: Database["public"]["Enums"]["gender"];
          style: Json;
          user_id: string;
        }[];
      };
      location_distance_km: {
        Args: { a_lat: number; a_lng: number; b_lat: number; b_lng: number };
        Returns: number;
      };
      mark_match_read: { Args: { p_match_id: string }; Returns: undefined };
      messaging_access: {
        Args: Record<PropertyKey, never>;
        Returns: {
          allowed: boolean;
          cancel_at_period_end: boolean;
          current_period_end: string;
          reason: string;
          subscription_status: string;
        }[];
      };
      moderation_hide_message: {
        Args: { p_message_id: string; p_operator: string; p_reason: string; p_report_id?: string };
        Returns: undefined;
      };
      moderation_hide_photo: {
        Args: { p_operator: string; p_photo_id: string; p_reason: string; p_report_id?: string };
        Returns: undefined;
      };
      moderation_request_reverification: {
        Args: { p_operator: string; p_reason: string; p_report_id?: string; p_user_id: string };
        Returns: undefined;
      };
      moderation_reset_display_name: {
        Args: { p_operator: string; p_reason: string; p_report_id?: string; p_user_id: string };
        Returns: undefined;
      };
      moderation_restore_message: {
        Args: { p_message_id: string; p_operator: string; p_reason: string; p_report_id?: string };
        Returns: undefined;
      };
      my_ai_chat_talker_count: { Args: { p_days?: number }; Returns: number };
      my_candidates_exhausted: { Args: Record<PropertyKey, never>; Returns: boolean };
      my_conversation_count: { Args: Record<PropertyKey, never>; Returns: number };
      my_duplicate_account: { Args: Record<PropertyKey, never>; Returns: string };
      my_recent_likeness_ratings: {
        Args: { p_limit?: number };
        Returns: {
          likeness_rating: number;
          responded_at: string;
        }[];
      };
      my_referral_code: { Args: Record<PropertyKey, never>; Returns: string };
      persona_interests: { Args: { p_persona_id: string; p_user_id: string }; Returns: string[] };
      persona_is_stale: { Args: { p_user_id: string }; Returns: boolean };
      post_site_notice: {
        Args: { p_body: string; p_operator: string; p_title: string };
        Returns: string;
      };
      prune_account_signals: { Args: { p_days?: number }; Returns: number };
      prune_discover_lists: { Args: { p_run_date: string }; Returns: number };
      prune_picks: { Args: Record<PropertyKey, never>; Returns: number };
      purge_stale_locations: { Args: Record<PropertyKey, never>; Returns: number };
      purge_user_data: {
        Args: { p_user_id: string };
        Returns: {
          bucket: string;
          path: string;
        }[];
      };
      recently_active: { Args: { p_last_active_at: string }; Returns: boolean };
      record_account_signal: {
        Args: { p_hash: string; p_kind: string; p_user_id: string };
        Returns: undefined;
      };
      record_age_verification_check: {
        Args: {
          p_detected_pose?: string;
          p_document_birth_date?: string;
          p_document_issuer?: string;
          p_document_name?: string;
          p_face_similarity?: number;
          p_face_threshold?: number;
          p_model?: string;
          p_now?: string;
          p_outcome: string;
          p_reasons: string[];
          p_verification_id: string;
        };
        Returns: boolean;
      };
      record_daily_counts: {
        Args: { p_now?: string };
        Returns: {
          active_users: number;
          day: string;
          paid_members: number;
          recorded_at: string;
        };
        SetofOptions: {
          from: "*";
          to: "daily_counts";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      record_google_play_purchase: {
        Args: { p_purchase: Json; p_purchase_token: string; p_user_id?: string };
        Returns: {
          outcome: string;
          should_acknowledge: boolean;
          status: string;
          user_id: string;
        }[];
      };
      record_identity_face: {
        Args: { p_face_id: string; p_matches?: Json; p_now?: string; p_verification_id: string };
        Returns: boolean;
      };
      record_signup_attribution: {
        Args: {
          p_campaign?: string;
          p_landed_at?: string;
          p_medium?: string;
          p_platform: string;
          p_source: string;
          p_user_id: string;
        };
        Returns: boolean;
      };
      referral_code_is_valid: { Args: { p_code: string }; Returns: boolean };
      refund_rate_limit: { Args: { p_name: string; p_user: string }; Returns: boolean };
      register_push_token: {
        Args: { p_platform: string; p_token: string; p_user_id: string };
        Returns: undefined;
      };
      release_message_notification: {
        Args: { p_match_id: string; p_notified_at: string; p_recipient_id: string };
        Returns: undefined;
      };
      release_message_push: {
        Args: { p_match_id: string; p_pushed_at: string; p_recipient_id: string };
        Returns: undefined;
      };
      release_ops_alert: { Args: { p_kind: string; p_notified_at: string }; Returns: undefined };
      release_reminder: {
        Args: { p_kind: string; p_notified_at: string; p_refs: string[]; p_user_id: string };
        Returns: undefined;
      };
      release_renewal_reminder: {
        Args: { p_period_end: string; p_user_id: string };
        Returns: undefined;
      };
      release_talk: {
        Args: {
          p_attempt?: number;
          p_error: string;
          p_give_up?: boolean;
          p_session_id: string;
          p_token_usage?: Json;
        };
        Returns: string;
      };
      release_talk_notification: {
        Args: { p_kind: string; p_notified_at: string; p_proposal_id: string };
        Returns: undefined;
      };
      release_talk_progress_push: {
        Args: { p_day: string; p_pushed_at: string; p_user_id: string };
        Returns: undefined;
      };
      reset_stale_sessions: {
        Args: { p_max_attempts: number; p_started_before: string };
        Returns: number;
      };
      respond_to_proposal: {
        Args: {
          p_accept: boolean;
          p_likeness_rating: number;
          p_proposal_id: string;
          p_user_id: string;
        };
        Returns: {
          counterpart_id: string;
          match_id: string;
          status: Database["public"]["Enums"]["proposal_status"];
        }[];
      };
      retire_test_agents: { Args: { p_limit?: number; p_min_age_days?: number }; Returns: number };
      review_age_verification: {
        Args: {
          p_block_retry?: boolean;
          p_decision: Database["public"]["Enums"]["review_status"];
          p_name_birth_date?: string;
          p_name_keys?: string[];
          p_reject_reason?: string;
          p_reviewer_id: string;
          p_verification_id: string;
        };
        Returns: {
          storage_path: string;
          user_id: string;
        }[];
      };
      save_discover_lists: { Args: { p_rows: Json; p_run_date: string }; Returns: number };
      save_talk_day: {
        Args: {
          p_day: number;
          p_flags?: Json;
          p_judgments?: Json;
          p_messages: Json;
          p_session_id: string;
          p_token_usage: Json;
          p_ttl_hours: number;
        };
        Returns: Json;
      };
      schedule_picks: { Args: { p_rows: Json }; Returns: number };
      search_discover: {
        Args: {
          p_limit?: number;
          p_max_age?: number;
          p_min_age?: number;
          p_offset?: number;
          p_prefecture?: string;
        };
        Returns: {
          age: number;
          display_name: string;
          interests: string[];
          intro: string;
          marriage_intent: string;
          photo_id: string;
          photo_preview: string;
          picked: boolean;
          prefecture: string;
          priorities: string[];
          user_id: string;
        }[];
      };
      service_phase: { Args: Record<PropertyKey, never>; Returns: string };
      set_ai_chat_enjoyed: {
        Args: { p_enjoyed: boolean; p_proposal_id: string };
        Returns: undefined;
      };
      set_first_photo: { Args: { p_photo_id: string }; Returns: undefined };
      set_service_phase: { Args: { p_operator: string; p_phase: string }; Returns: string };
      sign_out_all_devices: { Args: Record<PropertyKey, never>; Returns: undefined };
      skip_picks: { Args: { p_ids: string[] }; Returns: number };
      stop_location_sharing: { Args: { p_user_id: string }; Returns: undefined };
      suspend_user: { Args: { p_user_id: string }; Returns: undefined };
      tokens_used_on: { Args: { p_run_date: string }; Returns: number };
      touch_activity: { Args: Record<PropertyKey, never>; Returns: undefined };
      unblock_user: { Args: { p_blocked_id: string }; Returns: undefined };
      unhide_discover_user: { Args: { p_target_id: string }; Returns: undefined };
      unread_message_count: { Args: Record<PropertyKey, never>; Returns: number };
      unregister_push_token: { Args: { p_token: string; p_user_id: string }; Returns: undefined };
      withhold_talk_day: {
        Args: {
          p_day: number;
          p_flags: Json;
          p_messages: Json;
          p_session_id: string;
          p_token_usage: Json;
        };
        Returns: Json;
      };
    };
    Enums: {
      ai_report_category:
        "offensive" | "sexual" | "discriminatory" | "personal_info" | "not_me" | "other";
      ai_report_source: "conversation" | "profile" | "preview" | "persona" | "ai_chat";
      conversation_flag_category:
        "solicitation" | "discrimination" | "sexual" | "harassment" | "minor" | "solicitation_sign";
      distance_band: "within_5km" | "within_10km" | "within_30km" | "within_50km" | "over_50km";
      document_type: "drivers_license" | "my_number_card" | "passport" | "residence_card";
      feedback_source: "home" | "after_match" | "withdrawal" | "contact";
      gender: "female" | "male" | "other";
      judgment_decision: "ok" | "ng";
      match_status: "active" | "closed";
      message_caution: "money" | "external" | "identity" | "compensated";
      pick_status: "queued" | "scheduled" | "skipped";
      profile_status: "onboarding" | "waitlisted" | "active" | "paused" | "banned" | "deleted";
      proposal_status: "pending" | "accepted" | "declined" | "expired";
      report_category: "minor" | "scam" | "married" | "impersonation" | "harassment" | "other";
      report_status: "open" | "resolved" | "dismissed";
      review_status: "pending" | "approved" | "rejected";
      session_side: "a" | "b";
      session_status: "queued" | "running" | "done" | "failed" | "talking";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema["CompositeTypes"] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {
      ai_report_category: [
        "offensive",
        "sexual",
        "discriminatory",
        "personal_info",
        "not_me",
        "other",
      ],
      ai_report_source: ["conversation", "profile", "preview", "persona", "ai_chat"],
      conversation_flag_category: [
        "solicitation",
        "discrimination",
        "sexual",
        "harassment",
        "minor",
        "solicitation_sign",
      ],
      distance_band: ["within_5km", "within_10km", "within_30km", "within_50km", "over_50km"],
      document_type: ["drivers_license", "my_number_card", "passport", "residence_card"],
      feedback_source: ["home", "after_match", "withdrawal", "contact"],
      gender: ["female", "male", "other"],
      judgment_decision: ["ok", "ng"],
      match_status: ["active", "closed"],
      message_caution: ["money", "external", "identity", "compensated"],
      pick_status: ["queued", "scheduled", "skipped"],
      profile_status: ["onboarding", "waitlisted", "active", "paused", "banned", "deleted"],
      proposal_status: ["pending", "accepted", "declined", "expired"],
      report_category: ["minor", "scam", "married", "impersonation", "harassment", "other"],
      report_status: ["open", "resolved", "dismissed"],
      review_status: ["pending", "approved", "rejected"],
      session_side: ["a", "b"],
      session_status: ["queued", "running", "done", "failed", "talking"],
    },
  },
} as const;
