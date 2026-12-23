export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      last_contacts: {
        Row: {
          direction: string
          duration_sec: number
          ended_at: string
          operator_ext: string
          operator_name: string
          peer: string
        }
        ComputedFields: never
        Insert: {
          direction?: string
          duration_sec?: number
          ended_at?: string
          operator_ext: string
          operator_name?: string
          peer: string
        }
        Update: {
          direction?: string
          duration_sec?: number
          ended_at?: string
          operator_ext?: string
          operator_name?: string
          peer?: string
        }
        Relationships: []
      }
      notice_requests: {
        Row: {
          condo_id: string
          created_at: string
          id: string
          message: string
          operator_ext: string
          operator_name: string
          reviewed_at: string | null
          source_token: string
          status: string
        }
        ComputedFields: never
        Insert: {
          condo_id?: string
          created_at?: string
          id?: string
          message: string
          operator_ext: string
          operator_name: string
          reviewed_at?: string | null
          source_token: string
          status?: string
        }
        Update: {
          condo_id?: string
          created_at?: string
          id?: string
          message?: string
          operator_ext?: string
          operator_name?: string
          reviewed_at?: string | null
          source_token?: string
          status?: string
        }
        Relationships: []
      }
      operator_interactions: {
        Row: {
          acknowledged_at: string | null
          created_at: string
          id: string
          kind: string
          payload: string
          sender_ext: string
          sender_name: string
          target_ext: string
        }
        ComputedFields: never
        Insert: {
          acknowledged_at?: string | null
          created_at?: string
          id?: string
          kind: string
          payload?: string
          sender_ext?: string
          sender_name?: string
          target_ext: string
        }
        Update: {
          acknowledged_at?: string | null
          created_at?: string
          id?: string
          kind?: string
          payload?: string
          sender_ext?: string
          sender_name?: string
          target_ext?: string
        }
        Relationships: []
      }
      operator_presence: {
        Row: {
          aa_enabled: boolean
          active_calls: number
          calls_answered: number
          dnd_reason: string
          ext: string
          operator_name: string
          state: string
          state_since: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          aa_enabled?: boolean
          active_calls?: number
          calls_answered?: number
          dnd_reason?: string
          ext: string
          operator_name?: string
          state?: string
          state_since?: string
          updated_at?: string
        }
        Update: {
          aa_enabled?: boolean
          active_calls?: number
          calls_answered?: number
          dnd_reason?: string
          ext?: string
          operator_name?: string
          state?: string
          state_since?: string
          updated_at?: string
        }
        Relationships: []
      }
      parked_calls: {
        Row: {
          active: boolean
          created_at: string
          expires_at: string
          id: string
          parked_by_ext: string
          parked_by_name: string
          peer: string
          picked_up_at: string | null
          picked_up_by: string | null
          slot: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          expires_at?: string
          id?: string
          parked_by_ext?: string
          parked_by_name?: string
          peer?: string
          picked_up_at?: string | null
          picked_up_by?: string | null
          slot: string
        }
        Update: {
          active?: boolean
          created_at?: string
          expires_at?: string
          id?: string
          parked_by_ext?: string
          parked_by_name?: string
          peer?: string
          picked_up_at?: string | null
          picked_up_by?: string | null
          slot?: string
        }
        Relationships: []
      }
      resident_contacts: {
        Row: {
          apartment: string
          condo: string
          name: string
          peer: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          apartment?: string
          condo?: string
          name: string
          peer: string
          updated_at?: string
        }
        Update: {
          apartment?: string
          condo?: string
          name?: string
          peer?: string
          updated_at?: string
        }
        Relationships: []
      }
      shift_recovery: {
        Row: {
          calls_answered: number
          ended: boolean
          ext: string
          operator_name: string
          saved_at: string
          token: string
        }
        ComputedFields: never
        Insert: {
          calls_answered: number
          ended?: boolean
          ext: string
          operator_name: string
          saved_at?: string
          token: string
        }
        Update: {
          calls_answered?: number
          ended?: boolean
          ext?: string
          operator_name?: string
          saved_at?: string
          token?: string
        }
        Relationships: []
      }
      shift_transfer_attempts: {
        Row: {
          attempts: number
          ext: string
          since: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          ext: string
          since?: string
        }
        Update: {
          attempts?: number
          ext?: string
          since?: string
        }
        Relationships: []
      }
      shift_transfers: {
        Row: {
          calls_answered: number
          claimed_at: string | null
          code: string
          expires_at: string
          id: string
          operator_name: string
          source_token: string
        }
        ComputedFields: never
        Insert: {
          calls_answered: number
          claimed_at?: string | null
          code: string
          expires_at?: string
          id?: string
          operator_name: string
          source_token: string
        }
        Update: {
          calls_answered?: number
          claimed_at?: string | null
          code?: string
          expires_at?: string
          id?: string
          operator_name?: string
          source_token?: string
        }
        Relationships: []
      }
      softphone_feedback: {
        Row: {
          app_version: string
          created_at: string
          ext: string
          id: string
          kind: string
          message: string
          operator_name: string
          read_at: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          app_version?: string
          created_at?: string
          ext: string
          id?: string
          kind: string
          message: string
          operator_name?: string
          read_at?: string | null
          status?: string
        }
        Update: {
          app_version?: string
          created_at?: string
          ext?: string
          id?: string
          kind?: string
          message?: string
          operator_name?: string
          read_at?: string | null
          status?: string
        }
        Relationships: []
      }
      supervisor_alerts: {
        Row: {
          created_at: string
          details: string
          ext: string
          id: string
          kind: string
          operator_name: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          details?: string
          ext: string
          id?: string
          kind: string
          operator_name?: string
        }
        Update: {
          created_at?: string
          details?: string
          ext?: string
          id?: string
          kind?: string
          operator_name?: string
        }
        Relationships: []
      }
      team_notices: {
        Row: {
          active: boolean
          author_name: string
          condo_id: string
          created_at: string
          expires_at: string | null
          id: string
          message: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          author_name?: string
          condo_id?: string
          created_at?: string
          expires_at?: string | null
          id?: string
          message: string
        }
        Update: {
          active?: boolean
          author_name?: string
          condo_id?: string
          created_at?: string
          expires_at?: string | null
          id?: string
          message?: string
        }
        Relationships: []
      }
      team_security: {
        Row: {
          id: number
          pin_hash: string
          pin_version: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          id?: number
          pin_hash: string
          pin_version?: number
          updated_at?: string
        }
        Update: {
          id?: number
          pin_hash?: string
          pin_version?: number
          updated_at?: string
        }
        Relationships: []
      }
      team_settings: {
        Row: {
          id: number
          operator_messaging_enabled: boolean
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          id?: number
          operator_messaging_enabled?: boolean
          updated_at?: string
        }
        Update: {
          id?: number
          operator_messaging_enabled?: boolean
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      change_team_pin: {
        Args: { p_current_pin: string; p_new_pin: string }
        Returns: boolean
      }
      claim_shift_transfer: {
        Args: { p_code: string; p_ext: string; p_name: string; p_token: string }
        Returns: number
      }
      create_shift_transfer: { Args: { p_token: string }; Returns: string }
      delete_resident_contact: {
        Args: { p_peer: string; p_pin: string }
        Returns: undefined
      }
      get_last_contact: {
        Args: { p_peer: string }
        Returns: {
          age_ms: number
          direction: string
          duration_sec: number
          ended_at: string
          operator_ext: string
          operator_name: string
          peer: string
        }[]
      }
      identify_resident_contact: {
        Args: { p_peer: string }
        Returns: {
          apartment: string
          condo: string
          name: string
          peer: string
          updated_at: string
        }[]
      }
      list_notice_requests: {
        Args: { p_pin?: string; p_token?: string }
        Returns: {
          condo_id: string
          created_at: string
          id: string
          message: string
          operator_ext: string
          operator_name: string
          status: string
        }[]
      }
      list_operator_presence: {
        Args: Record<PropertyKey, never>
        Returns: {
          aa_enabled: boolean
          active_calls: number
          age_ms: number
          dnd_reason: string
          ext: string
          operator_name: string
          state: string
          state_age_ms: number
          state_since: string
          updated_at: string
        }[]
      }
      list_operator_presence_v2: {
        Args: Record<PropertyKey, never>
        Returns: {
          aa_enabled: boolean
          active_calls: number
          age_ms: number
          calls_answered: number
          dnd_reason: string
          ext: string
          operator_name: string
          state: string
          state_age_ms: number
          state_since: string
          updated_at: string
        }[]
      }
      list_resident_contacts: {
        Args: { p_offset?: number; p_pin: string; p_search?: string }
        Returns: {
          apartment: string
          condo: string
          name: string
          peer: string
          updated_at: string
        }[]
        SetofOptions: {
          from: "*"
          to: "resident_contacts"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      list_softphone_feedback: {
        Args: { p_pin: string }
        Returns: {
          app_version: string
          created_at: string
          ext: string
          id: string
          kind: string
          message: string
          operator_name: string
          read_at: string
          status: string
        }[]
      }
      lookup_resident_contact: {
        Args: { p_peer: string; p_pin: string }
        Returns: {
          apartment: string
          condo: string
          name: string
          peer: string
          updated_at: string
        }[]
        SetofOptions: {
          from: "*"
          to: "resident_contacts"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      mark_softphone_feedback_read: {
        Args: { p_id: string; p_pin: string }
        Returns: boolean
      }
      recover_shift_count: {
        Args: { p_ext: string; p_name: string; p_token: string }
        Returns: number
      }
      review_notice_request: {
        Args: {
          p_approve: boolean
          p_hours?: number
          p_id: string
          p_pin: string
        }
        Returns: boolean
      }
      save_resident_contact: {
        Args: {
          p_apartment: string
          p_condo: string
          p_name: string
          p_peer: string
          p_pin: string
        }
        Returns: {
          apartment: string
          condo: string
          name: string
          peer: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "resident_contacts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      save_shift_recovery: {
        Args: {
          p_count: number
          p_end?: boolean
          p_ext: string
          p_name: string
          p_token: string
        }
        Returns: boolean
      }
      submit_notice_request: {
        Args: { p_condo: string; p_message: string; p_token: string }
        Returns: boolean
      }
      submit_softphone_feedback: {
        Args: {
          p_app_version: string
          p_ext: string
          p_kind: string
          p_message: string
          p_operator_name: string
        }
        Returns: string
      }
      unread_softphone_feedback_count: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      verify_team_pin: { Args: { p_pin: string }; Returns: boolean }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
