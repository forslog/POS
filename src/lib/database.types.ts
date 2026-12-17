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
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      admin_notifications: {
        Row: {
          created_at: string
          entity_id: string | null
          entity_type: string | null
          id: string
          message: string
          notification_type: string
          organization_id: string
          read_at: string | null
          recipient_uid: string
          title: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          message: string
          notification_type: string
          organization_id: string
          read_at?: string | null
          recipient_uid: string
          title: string
        }
        Update: {
          cancelled_at?: string | null
          cancelled_by?: string | null
          cancellation_reason?: string | null
          created_at?: string
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          message?: string
          notification_type?: string
          organization_id?: string
          read_at?: string | null
          recipient_uid?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "admin_notifications_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_logs: {
        Row: {
          action: string
          actor_uid: string
          after_data: Json | null
          before_data: Json | null
          created_at: string
          demo_population_batch_id: string | null
          device_id: string | null
          entity_id: string | null
          entity_type: string
          id: string
          ip_address: unknown
          is_demo: boolean
          organization_id: string
          store_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_uid: string
          after_data?: Json | null
          before_data?: Json | null
          created_at?: string
          demo_population_batch_id?: string | null
          device_id?: string | null
          entity_id?: string | null
          entity_type: string
          id?: string
          ip_address?: unknown
          is_demo?: boolean
          organization_id: string
          store_id?: string | null
          updated_at?: string
        }
        Update: {
          action?: string
          actor_uid?: string
          after_data?: Json | null
          before_data?: Json | null
          created_at?: string
          demo_population_batch_id?: string | null
          device_id?: string | null
          entity_id?: string | null
          entity_type?: string
          id?: string
          ip_address?: unknown
          is_demo?: boolean
          organization_id?: string
          store_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "audit_logs_device_fk"
            columns: ["organization_id", "device_id"]
            isOneToOne: false
            referencedRelation: "devices"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "audit_logs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "audit_logs_store_fk"
            columns: ["organization_id", "store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      brands: {
        Row: {
          created_at: string
          demo_population_batch_id: string | null
          id: string
          is_demo: boolean
          name: string
          organization_id: string
          slug: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          demo_population_batch_id?: string | null
          id?: string
          is_demo?: boolean
          name: string
          organization_id: string
          slug: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          demo_population_batch_id?: string | null
          id?: string
          is_demo?: boolean
          name?: string
          organization_id?: string
          slug?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "brands_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      cart_lines: {
        Row: {
          cart_id: string
          created_at: string
          id: string
          organization_id: string
          product_id: string
          quantity: number
          unit_price_minor: number
          updated_at: string
          variant_id: string | null
        }
        ComputedFields: never
        Insert: {
          cart_id: string
          created_at?: string
          id?: string
          organization_id: string
          product_id: string
          quantity: number
          unit_price_minor: number
          updated_at?: string
          variant_id?: string | null
        }
        Update: {
          cart_id?: string
          created_at?: string
          id?: string
          organization_id?: string
          product_id?: string
          quantity?: number
          unit_price_minor?: number
          updated_at?: string
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "cart_lines_cart_fk"
            columns: ["organization_id", "cart_id"]
            isOneToOne: false
            referencedRelation: "carts"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "cart_lines_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cart_lines_product_fk"
            columns: ["organization_id", "product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "cart_lines_product_fk"
            columns: ["organization_id", "product_id"]
            isOneToOne: false
            referencedRelation: "storefront_products"
            referencedColumns: ["organization_id", "product_id"]
          },
          {
            foreignKeyName: "cart_lines_variant_fk"
            columns: ["organization_id", "variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      carts: {
        Row: {
          created_at: string
          currency: string
          customer_id: string | null
          expires_at: string | null
          id: string
          organization_id: string
          session_key: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          currency?: string
          customer_id?: string | null
          expires_at?: string | null
          id?: string
          organization_id: string
          session_key?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          currency?: string
          customer_id?: string | null
          expires_at?: string | null
          id?: string
          organization_id?: string
          session_key?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "carts_customer_fk"
            columns: ["organization_id", "customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "carts_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      cash_movements: {
        Row: {
          actor_uid: string
          amount_minor: number
          created_at: string
          currency: string
          id: string
          movement_type: string
          organization_id: string
          reason: string
          reference_id: string | null
          reference_type: string | null
          register_session_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          actor_uid: string
          amount_minor: number
          created_at?: string
          currency?: string
          id?: string
          movement_type: string
          organization_id: string
          reason: string
          reference_id?: string | null
          reference_type?: string | null
          register_session_id: string
          updated_at?: string
        }
        Update: {
          actor_uid?: string
          amount_minor?: number
          created_at?: string
          currency?: string
          id?: string
          movement_type?: string
          organization_id?: string
          reason?: string
          reference_id?: string | null
          reference_type?: string | null
          register_session_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "cash_movements_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_movements_session_fk"
            columns: ["organization_id", "register_session_id"]
            isOneToOne: false
            referencedRelation: "register_sessions"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      categories: {
        Row: {
          created_at: string
          deleted_at: string | null
          demo_population_batch_id: string | null
          description: string | null
          id: string
          is_active: boolean
          is_demo: boolean
          name: string
          organization_id: string
          parent_id: string | null
          slug: string
          sort_order: number
          tax_bps: number | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deleted_at?: string | null
          demo_population_batch_id?: string | null
          description?: string | null
          id?: string
          is_active?: boolean
          is_demo?: boolean
          name: string
          organization_id: string
          parent_id?: string | null
          slug: string
          sort_order?: number
          tax_bps?: number | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          demo_population_batch_id?: string | null
          description?: string | null
          id?: string
          is_active?: boolean
          is_demo?: boolean
          name?: string
          organization_id?: string
          parent_id?: string | null
          slug?: string
          sort_order?: number
          tax_bps?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "categories_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "categories_parent_fk"
            columns: ["organization_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      cloud_outbox: {
        Row: {
          acked_at: string | null
          actor_uid: string | null
          aggregate_version: number
          attempt_count: number
          created_at: string
          device_id: string | null
          entity_id: string
          entity_type: string
          event_id: string
          last_error: string | null
          next_retry_at: string
          operation: string
          organization_id: string
          payload: NonNullable<Json>
          payload_hash: string
          payload_version: number
          status: string
          store_id: string | null
        }
        ComputedFields: never
        Insert: {
          acked_at?: string | null
          actor_uid?: string | null
          aggregate_version?: number
          attempt_count?: number
          created_at?: string
          device_id?: string | null
          entity_id: string
          entity_type: string
          event_id?: string
          last_error?: string | null
          next_retry_at?: string
          operation: string
          organization_id: string
          payload: NonNullable<Json>
          payload_hash: string
          payload_version?: number
          status?: string
          store_id?: string | null
        }
        Update: {
          acked_at?: string | null
          actor_uid?: string | null
          aggregate_version?: number
          attempt_count?: number
          created_at?: string
          device_id?: string | null
          entity_id?: string
          entity_type?: string
          event_id?: string
          last_error?: string | null
          next_retry_at?: string
          operation?: string
          organization_id?: string
          payload?: NonNullable<Json>
          payload_hash?: string
          payload_version?: number
          status?: string
          store_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "cloud_outbox_device_fk"
            columns: ["organization_id", "device_id"]
            isOneToOne: false
            referencedRelation: "devices"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "cloud_outbox_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cloud_outbox_store_fk"
            columns: ["organization_id", "store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      cod_collections: {
        Row: {
          amount_minor: number
          collected_at: string
          courier_uid: string
          device_id: string
          id: string
          idempotency_key: string
          order_id: string
          organization_id: string
          payload_hash: string
          recipient_name: string
          recorded_by_uid: string
          reconciled_at: string | null
          reconciliation_id: string | null
          signature_storage_path: string | null
          store_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount_minor: number
          collected_at?: string
          courier_uid: string
          device_id?: string
          id?: string
          idempotency_key: string
          order_id: string
          organization_id: string
          payload_hash?: string
          recipient_name?: string
          recorded_by_uid?: string
          reconciled_at?: string | null
          reconciliation_id?: string | null
          signature_storage_path?: string | null
          store_id?: string | null
        }
        Update: {
          amount_minor?: number
          collected_at?: string
          courier_uid?: string
          device_id?: string
          id?: string
          idempotency_key?: string
          order_id?: string
          organization_id?: string
          payload_hash?: string
          recipient_name?: string
          recorded_by_uid?: string
          reconciled_at?: string | null
          reconciliation_id?: string | null
          signature_storage_path?: string | null
          store_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "cod_collections_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cod_collections_organization_id_order_id_fkey"
            columns: ["organization_id", "order_id"]
            isOneToOne: false
            referencedRelation: "web_orders"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "cod_collections_store_fk"
            columns: ["organization_id", "store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "cod_collections_reconciliation_fk"
            columns: ["reconciliation_id"]
            isOneToOne: false
            referencedRelation: "courier_reconciliations"
            referencedColumns: ["id"]
          },
        ]
      }
      courier_reconciliations: {
        Row: {
          collection_ids: string[]
          courier_uid: string
          created_at: string
          expected_minor: number
          handed_over_minor: number
          id: string
          idempotency_key: string
          justification: string | null
          organization_id: string
          payload_hash: string
          store_id: string
          variance_minor: number
          verified_by_uid: string
        }
        ComputedFields: never
        Insert: {
          collection_ids: string[]
          courier_uid: string
          created_at?: string
          expected_minor: number
          handed_over_minor: number
          id?: string
          idempotency_key: string
          justification?: string | null
          organization_id: string
          payload_hash: string
          store_id: string
          variance_minor: number
          verified_by_uid: string
        }
        Update: {
          collection_ids?: string[]
          courier_uid?: string
          created_at?: string
          expected_minor?: number
          handed_over_minor?: number
          id?: string
          idempotency_key?: string
          justification?: string | null
          organization_id?: string
          payload_hash?: string
          store_id?: string
          variance_minor?: number
          verified_by_uid?: string
        }
        Relationships: [
          {
            foreignKeyName: "courier_reconciliations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "courier_reconciliations_organization_id_store_id_fkey"
            columns: ["organization_id", "store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      coupons: {
        Row: {
          code: string
          created_at: string
          discount_type: string
          discount_value: number
          ends_at: string | null
          id: string
          is_active: boolean
          organization_id: string
          starts_at: string | null
          updated_at: string
          usage_count: number
          usage_limit: number | null
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string
          discount_type: string
          discount_value: number
          ends_at?: string | null
          id?: string
          is_active?: boolean
          organization_id: string
          starts_at?: string | null
          updated_at?: string
          usage_count?: number
          usage_limit?: number | null
        }
        Update: {
          code?: string
          created_at?: string
          discount_type?: string
          discount_value?: number
          ends_at?: string | null
          id?: string
          is_active?: boolean
          organization_id?: string
          starts_at?: string | null
          updated_at?: string
          usage_count?: number
          usage_limit?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "coupons_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_account_licenses: {
        Row: {
          account_id: string
          created_at: string
          expires_at: string | null
          id: string
          max_organizations: number
          max_stores: number
          max_servers: number
          max_registers: number
          max_terminals: number
          starts_at: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          created_at?: string
          expires_at?: string | null
          id?: string
          max_organizations: number
          max_stores?: number
          max_servers?: number
          max_registers?: number
          max_terminals?: number
          starts_at?: string
          status?: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          created_at?: string
          expires_at?: string | null
          id?: string
          max_organizations?: number
          max_stores?: number
          max_servers?: number
          max_registers?: number
          max_terminals?: number
          starts_at?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "customer_account_licenses_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "customer_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_account_members: {
        Row: {
          account_id: string
          created_at: string
          created_by: string
          id: string
          organization_id: string | null
          role: string
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          created_at?: string
          created_by: string
          id?: string
          organization_id?: string | null
          role: string
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          account_id?: string
          created_at?: string
          created_by?: string
          id?: string
          organization_id?: string | null
          role?: string
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "customer_account_members_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "customer_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_account_members_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_accounts: {
        Row: {
          admin_mode: string
          created_at: string
          created_by: string
          id: string
          name: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          admin_mode?: string
          created_at?: string
          created_by: string
          id?: string
          name: string
          status?: string
          updated_at?: string
        }
        Update: {
          admin_mode?: string
          created_at?: string
          created_by?: string
          id?: string
          name?: string
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      customer_addresses: {
        Row: {
          address_line1: string
          address_line2: string | null
          city: string | null
          country_code: string
          created_at: string
          customer_id: string
          id: string
          is_default: boolean
          label: string | null
          organization_id: string
          phone: string | null
          postal_code: string | null
          recipient_name: string
          region: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          address_line1: string
          address_line2?: string | null
          city?: string | null
          country_code?: string
          created_at?: string
          customer_id: string
          id?: string
          is_default?: boolean
          label?: string | null
          organization_id: string
          phone?: string | null
          postal_code?: string | null
          recipient_name: string
          region?: string | null
          updated_at?: string
        }
        Update: {
          address_line1?: string
          address_line2?: string | null
          city?: string | null
          country_code?: string
          created_at?: string
          customer_id?: string
          id?: string
          is_default?: boolean
          label?: string | null
          organization_id?: string
          phone?: string | null
          postal_code?: string | null
          recipient_name?: string
          region?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "customer_addresses_customer_fk"
            columns: ["organization_id", "customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "customer_addresses_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      customers: {
        Row: {
          created_at: string
          customer_code: string | null
          demo_population_batch_id: string | null
          email: string | null
          firebase_uid: string | null
          full_name: string
          id: string
          is_active: boolean
          is_demo: boolean
          metadata: NonNullable<Json>
          notes: string | null
          organization_id: string
          phone: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          customer_code?: string | null
          demo_population_batch_id?: string | null
          email?: string | null
          firebase_uid?: string | null
          full_name: string
          id?: string
          is_active?: boolean
          is_demo?: boolean
          metadata?: NonNullable<Json>
          notes?: string | null
          organization_id: string
          phone?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          customer_code?: string | null
          demo_population_batch_id?: string | null
          email?: string | null
          firebase_uid?: string | null
          full_name?: string
          id?: string
          is_active?: boolean
          is_demo?: boolean
          metadata?: NonNullable<Json>
          notes?: string | null
          organization_id?: string
          phone?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "customers_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      delivery_zones: {
        Row: {
          country_code: string
          created_at: string
          id: string
          is_active: boolean
          name: string
          organization_id: string
          price_minor: number
          regions: string[]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          country_code?: string
          created_at?: string
          id?: string
          is_active?: boolean
          name: string
          organization_id: string
          price_minor?: number
          regions?: string[]
          updated_at?: string
        }
        Update: {
          country_code?: string
          created_at?: string
          id?: string
          is_active?: boolean
          name?: string
          organization_id?: string
          price_minor?: number
          regions?: string[]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "delivery_zones_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      demo_population_batches: {
        Row: {
          batch_key: string
          brand_ids: string[]
          category_ids: string[]
          cleaned_at: string | null
          counts: NonNullable<Json>
          created_at: string
          created_by: string
          customer_ids: string[]
          goods_receipt_ids: string[]
          id: string
          order_ids: string[]
          organization_id: string
          product_ids: string[]
          purchase_order_ids: string[]
          status: string
          stock_balance_ids: string[]
          stock_movement_ids: string[]
          store_id: string
          supplier_ids: string[]
        }
        ComputedFields: never
        Insert: {
          batch_key: string
          brand_ids?: string[]
          category_ids?: string[]
          cleaned_at?: string | null
          counts?: NonNullable<Json>
          created_at?: string
          created_by: string
          customer_ids?: string[]
          goods_receipt_ids?: string[]
          id?: string
          order_ids?: string[]
          organization_id: string
          product_ids?: string[]
          purchase_order_ids?: string[]
          status?: string
          stock_balance_ids?: string[]
          stock_movement_ids?: string[]
          store_id: string
          supplier_ids?: string[]
        }
        Update: {
          batch_key?: string
          brand_ids?: string[]
          category_ids?: string[]
          cleaned_at?: string | null
          counts?: NonNullable<Json>
          created_at?: string
          created_by?: string
          customer_ids?: string[]
          goods_receipt_ids?: string[]
          id?: string
          order_ids?: string[]
          organization_id?: string
          product_ids?: string[]
          purchase_order_ids?: string[]
          status?: string
          stock_balance_ids?: string[]
          stock_movement_ids?: string[]
          store_id?: string
          supplier_ids?: string[]
        }
        Relationships: [
          {
            foreignKeyName: "demo_population_batches_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demo_population_batches_organization_id_store_id_fkey"
            columns: ["organization_id", "store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      devices: {
        Row: {
          created_at: string
          device_uid: string
          id: string
          last_seen_at: string | null
          metadata: NonNullable<Json>
          name: string
          organization_id: string
          platform: string
          register_id: string | null
          status: string
          store_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          device_uid: string
          id?: string
          last_seen_at?: string | null
          metadata?: NonNullable<Json>
          name: string
          organization_id: string
          platform: string
          register_id?: string | null
          status?: string
          store_id?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          device_uid?: string
          id?: string
          last_seen_at?: string | null
          metadata?: NonNullable<Json>
          name?: string
          organization_id?: string
          platform?: string
          register_id?: string | null
          status?: string
          store_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "devices_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "devices_register_fk"
            columns: ["organization_id", "register_id"]
            isOneToOne: false
            referencedRelation: "registers"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "devices_store_fk"
            columns: ["organization_id", "store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      discounts_applied: {
        Row: {
          amount_minor: number
          approved_by: string | null
          created_at: string
          discount_type: string
          id: string
          organization_id: string
          promotion_id: string | null
          reason: string | null
          sale_id: string
          sale_line_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount_minor: number
          approved_by?: string | null
          created_at?: string
          discount_type: string
          id?: string
          organization_id: string
          promotion_id?: string | null
          reason?: string | null
          sale_id: string
          sale_line_id?: string | null
          updated_at?: string
        }
        Update: {
          amount_minor?: number
          approved_by?: string | null
          created_at?: string
          discount_type?: string
          id?: string
          organization_id?: string
          promotion_id?: string | null
          reason?: string | null
          sale_id?: string
          sale_line_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "discounts_applied_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "discounts_promotion_fk"
            columns: ["organization_id", "promotion_id"]
            isOneToOne: false
            referencedRelation: "promotions"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "discounts_sale_fk"
            columns: ["organization_id", "sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "discounts_sale_line_fk"
            columns: ["organization_id", "sale_line_id"]
            isOneToOne: false
            referencedRelation: "sale_lines"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      entitlements: {
        Row: {
          created_at: string
          enabled: boolean
          entitlement_key: string
          id: string
          metadata: NonNullable<Json>
          organization_id: string
          quantity_limit: number | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          enabled?: boolean
          entitlement_key: string
          id?: string
          metadata?: NonNullable<Json>
          organization_id: string
          quantity_limit?: number | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          enabled?: boolean
          entitlement_key?: string
          id?: string
          metadata?: NonNullable<Json>
          organization_id?: string
          quantity_limit?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "entitlements_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      expenses: {
        Row: {
          amount_minor: number
          category: string
          created_at: string
          currency: string
          description: string
          expense_number: string
          id: string
          occurred_at: string
          organization_id: string
          paid_by: string
          receipt_media_id: string | null
          register_session_id: string | null
          store_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount_minor: number
          category: string
          created_at?: string
          currency?: string
          description: string
          expense_number: string
          id?: string
          occurred_at?: string
          organization_id: string
          paid_by: string
          receipt_media_id?: string | null
          register_session_id?: string | null
          store_id?: string | null
        }
        Update: {
          amount_minor?: number
          category?: string
          created_at?: string
          currency?: string
          description?: string
          expense_number?: string
          id?: string
          occurred_at?: string
          organization_id?: string
          paid_by?: string
          receipt_media_id?: string | null
          register_session_id?: string | null
          store_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "expenses_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expenses_organization_id_receipt_media_id_fkey"
            columns: ["organization_id", "receipt_media_id"]
            isOneToOne: false
            referencedRelation: "media_assets"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "expenses_organization_id_register_session_id_fkey"
            columns: ["organization_id", "register_session_id"]
            isOneToOne: false
            referencedRelation: "register_sessions"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "expenses_organization_id_store_id_fkey"
            columns: ["organization_id", "store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      goods_receipt_lines: {
        Row: {
          created_at: string
          demo_population_batch_id: string | null
          goods_receipt_id: string
          id: string
          is_demo: boolean
          organization_id: string
          product_id: string
          purchase_order_line_id: string
          quantity_received: number
          unit_cost_minor: number
          variant_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          demo_population_batch_id?: string | null
          goods_receipt_id: string
          id?: string
          is_demo?: boolean
          organization_id: string
          product_id: string
          purchase_order_line_id: string
          quantity_received: number
          unit_cost_minor: number
          variant_id?: string | null
        }
        Update: {
          created_at?: string
          demo_population_batch_id?: string | null
          goods_receipt_id?: string
          id?: string
          is_demo?: boolean
          organization_id?: string
          product_id?: string
          purchase_order_line_id?: string
          quantity_received?: number
          unit_cost_minor?: number
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "goods_receipt_lines_demo_batch_fk"
            columns: ["demo_population_batch_id"]
            isOneToOne: false
            referencedRelation: "demo_population_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "goods_receipt_lines_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "goods_receipt_lines_po_line_fk"
            columns: ["organization_id", "purchase_order_line_id"]
            isOneToOne: false
            referencedRelation: "purchase_order_lines"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "goods_receipt_lines_product_fk"
            columns: ["organization_id", "product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "goods_receipt_lines_product_fk"
            columns: ["organization_id", "product_id"]
            isOneToOne: false
            referencedRelation: "storefront_products"
            referencedColumns: ["organization_id", "product_id"]
          },
          {
            foreignKeyName: "goods_receipt_lines_receipt_fk"
            columns: ["organization_id", "goods_receipt_id"]
            isOneToOne: false
            referencedRelation: "goods_receipts"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "goods_receipt_lines_variant_fk"
            columns: ["organization_id", "variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      goods_receipts: {
        Row: {
          created_at: string
          demo_population_batch_id: string | null
          id: string
          is_demo: boolean
          organization_id: string
          purchase_order_id: string
          receipt_number: string
          received_at: string
          received_by: string
          status: string
          updated_at: string
          warehouse_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          demo_population_batch_id?: string | null
          id?: string
          is_demo?: boolean
          organization_id: string
          purchase_order_id: string
          receipt_number: string
          received_at?: string
          received_by: string
          status?: string
          updated_at?: string
          warehouse_id: string
        }
        Update: {
          created_at?: string
          demo_population_batch_id?: string | null
          id?: string
          is_demo?: boolean
          organization_id?: string
          purchase_order_id?: string
          receipt_number?: string
          received_at?: string
          received_by?: string
          status?: string
          updated_at?: string
          warehouse_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "goods_receipts_order_fk"
            columns: ["organization_id", "purchase_order_id"]
            isOneToOne: false
            referencedRelation: "purchase_orders"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "goods_receipts_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "goods_receipts_warehouse_fk"
            columns: ["organization_id", "warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      keepalive_pings: {
        Row: {
          created_at: string
          id: number
          label: string | null
          note: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: number
          label?: string | null
          note?: string | null
          updated_at?: string | null
        }
        Update: {
          created_at?: string
          id?: number
          label?: string | null
          note?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      media_assets: {
        Row: {
          bucket_id: string
          created_at: string
          created_by: string
          entity_id: string
          entity_type: string
          height: number | null
          id: string
          mime_type: string
          object_path: string
          organization_id: string
          sha256: string
          size_bytes: number
          sync_status: string
          updated_at: string
          width: number | null
        }
        ComputedFields: never
        Insert: {
          bucket_id: string
          created_at?: string
          created_by: string
          entity_id: string
          entity_type: string
          height?: number | null
          id?: string
          mime_type: string
          object_path: string
          organization_id: string
          sha256: string
          size_bytes: number
          sync_status?: string
          updated_at?: string
          width?: number | null
        }
        Update: {
          bucket_id?: string
          created_at?: string
          created_by?: string
          entity_id?: string
          entity_type?: string
          height?: number | null
          id?: string
          mime_type?: string
          object_path?: string
          organization_id?: string
          sha256?: string
          size_bytes?: number
          sync_status?: string
          updated_at?: string
          width?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "media_assets_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      member_store_scopes: {
        Row: {
          created_at: string
          id: string
          member_id: string
          organization_id: string
          store_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          member_id: string
          organization_id: string
          store_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          member_id?: string
          organization_id?: string
          store_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "member_store_scopes_member_fk"
            columns: ["organization_id", "member_id"]
            isOneToOne: false
            referencedRelation: "organization_members"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "member_store_scopes_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "member_store_scopes_store_fk"
            columns: ["organization_id", "store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      membership_requests: {
        Row: {
          assigned_role: string | null
          created_at: string
          display_name: string | null
          id: string
          organization_id: string
          requested_at: string
          requester_email: string
          requester_uid: string
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assigned_role?: string | null
          created_at?: string
          display_name?: string | null
          id?: string
          organization_id: string
          requested_at?: string
          requester_email: string
          requester_uid: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          assigned_role?: string | null
          created_at?: string
          display_name?: string | null
          id?: string
          organization_id?: string
          requested_at?: string
          requester_email?: string
          requester_uid?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "membership_requests_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      membership_role_change_requests: {
        Row: {
          id: string
          organization_id: string
          previous_role: string
          reason: string | null
          requested_at: string
          requested_role: string
          requester_uid: string
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          organization_id: string
          previous_role: string
          reason?: string | null
          requested_at?: string
          requested_role: string
          requester_uid: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
        }
        Update: {
          id?: string
          organization_id?: string
          previous_role?: string
          reason?: string | null
          requested_at?: string
          requested_role?: string
          requester_uid?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "membership_role_change_requests_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      mutation_receipts: {
        Row: {
          created_at: string
          demo_population_batch_id: string | null
          entity_id: string | null
          entity_type: string
          id: string
          idempotency_key: string
          is_demo: boolean
          organization_id: string
          payload_hash: string
          result: NonNullable<Json>
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          demo_population_batch_id?: string | null
          entity_id?: string | null
          entity_type: string
          id?: string
          idempotency_key: string
          is_demo?: boolean
          organization_id: string
          payload_hash: string
          result?: NonNullable<Json>
          updated_at?: string
        }
        Update: {
          created_at?: string
          demo_population_batch_id?: string | null
          entity_id?: string | null
          entity_type?: string
          id?: string
          idempotency_key?: string
          is_demo?: boolean
          organization_id?: string
          payload_hash?: string
          result?: NonNullable<Json>
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "mutation_receipts_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      order_status_history: {
        Row: {
          changed_by: string | null
          created_at: string
          demo_population_batch_id: string | null
          from_status: string | null
          id: string
          is_demo: boolean
          note: string | null
          order_id: string
          organization_id: string
          to_status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          changed_by?: string | null
          created_at?: string
          demo_population_batch_id?: string | null
          from_status?: string | null
          id?: string
          is_demo?: boolean
          note?: string | null
          order_id: string
          organization_id: string
          to_status: string
          updated_at?: string
        }
        Update: {
          changed_by?: string | null
          created_at?: string
          demo_population_batch_id?: string | null
          from_status?: string | null
          id?: string
          is_demo?: boolean
          note?: string | null
          order_id?: string
          organization_id?: string
          to_status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "order_status_history_order_fk"
            columns: ["organization_id", "order_id"]
            isOneToOne: false
            referencedRelation: "web_orders"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "order_status_history_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organization_invitations: {
        Row: {
          accepted_at: string | null
          accepted_by: string | null
          created_at: string
          email: string
          expires_at: string
          id: string
          invited_by: string
          max_discount_bps: number
          max_refund_minor: number
          organization_id: string
          revoked_at: string | null
          role: string
          store_ids: string[]
          token_hash: string
          updated_at: string
        }
        Insert: {
          accepted_at?: string | null
          accepted_by?: string | null
          created_at?: string
          email: string
          expires_at: string
          id?: string
          invited_by: string
          max_discount_bps?: number
          max_refund_minor?: number
          organization_id: string
          revoked_at?: string | null
          role: string
          store_ids?: string[]
          token_hash: string
          updated_at?: string
        }
        Update: {
          accepted_at?: string | null
          accepted_by?: string | null
          created_at?: string
          email?: string
          expires_at?: string
          id?: string
          invited_by?: string
          max_discount_bps?: number
          max_refund_minor?: number
          organization_id?: string
          revoked_at?: string | null
          role?: string
          store_ids?: string[]
          token_hash?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "organization_invitations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organization_members: {
        Row: {
          created_at: string
          display_name: string | null
          email: string | null
          firebase_uid: string
          id: string
          invited_by: string | null
          is_active: boolean
          joined_at: string | null
          max_discount_bps: number
          max_refund_minor: number
          organization_id: string
          role: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          display_name?: string | null
          email?: string | null
          firebase_uid: string
          id?: string
          invited_by?: string | null
          is_active?: boolean
          joined_at?: string | null
          max_discount_bps?: number
          max_refund_minor?: number
          organization_id: string
          role: string
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          display_name?: string | null
          email?: string | null
          firebase_uid?: string
          id?: string
          invited_by?: string | null
          is_active?: boolean
          joined_at?: string | null
          max_discount_bps?: number
          max_refund_minor?: number
          organization_id?: string
          role?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "organization_members_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organizations: {
        Row: {
          country_code: string
          created_at: string
          currency: string
          customer_account_id: string | null
          default_currency: string
          default_tax_bps: number
          deleted_at: string | null
          demo_checkout_enabled: boolean
          id: string
          name: string
          owner_uid: string
          public_storefront_enabled: boolean
          settings: NonNullable<Json>
          slug: string
          status: string
          timezone: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          country_code?: string
          created_at?: string
          currency?: string
          customer_account_id?: string | null
          default_currency?: string
          default_tax_bps?: number
          deleted_at?: string | null
          demo_checkout_enabled?: boolean
          id?: string
          name: string
          owner_uid: string
          public_storefront_enabled?: boolean
          settings?: NonNullable<Json>
          slug: string
          status?: string
          timezone?: string
          updated_at?: string
        }
        Update: {
          country_code?: string
          created_at?: string
          currency?: string
          customer_account_id?: string | null
          default_currency?: string
          default_tax_bps?: number
          deleted_at?: string | null
          demo_checkout_enabled?: boolean
          id?: string
          name?: string
          owner_uid?: string
          public_storefront_enabled?: boolean
          settings?: NonNullable<Json>
          slug?: string
          status?: string
          timezone?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "organizations_customer_account_id_fkey"
            columns: ["customer_account_id"]
            isOneToOne: false
            referencedRelation: "customer_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      payments: {
        Row: {
          amount_minor: number
          created_at: string
          currency: string
          id: string
          idempotency_key: string
          organization_id: string
          paid_at: string
          payment_method: string
          provider: string | null
          provider_reference: string | null
          received_by: string
          sale_id: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount_minor: number
          created_at?: string
          currency?: string
          id?: string
          idempotency_key: string
          organization_id: string
          paid_at?: string
          payment_method: string
          provider?: string | null
          provider_reference?: string | null
          received_by: string
          sale_id: string
          status?: string
          updated_at?: string
        }
        Update: {
          amount_minor?: number
          created_at?: string
          currency?: string
          id?: string
          idempotency_key?: string
          organization_id?: string
          paid_at?: string
          payment_method?: string
          provider?: string | null
          provider_reference?: string | null
          received_by?: string
          sale_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "payments_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_sale_fk"
            columns: ["organization_id", "sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      permissions: {
        Row: {
          description: string
          module: string
          permission_key: string
        }
        ComputedFields: never
        Insert: {
          description: string
          module: string
          permission_key: string
        }
        Update: {
          description?: string
          module?: string
          permission_key?: string
        }
        Relationships: []
      }
      pos_cart_drafts: {
        Row: {
          amount_tendered_minor: number
          create_payload_hash: string | null
          created_at: string
          created_by: string
          customer_name: string
          discount_minor: number
          id: string
          idempotency_key: string
          items: NonNullable<Json>
          organization_id: string
          payment_method: string
          register_id: string
          register_session_id: string
          sale_id: string | null
          status: string
          store_id: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          amount_tendered_minor?: number
          create_payload_hash?: string | null
          created_at?: string
          created_by: string
          customer_name?: string
          discount_minor?: number
          id?: string
          idempotency_key: string
          items?: NonNullable<Json>
          organization_id: string
          payment_method?: string
          register_id: string
          register_session_id: string
          sale_id?: string | null
          status?: string
          store_id: string
          updated_at?: string
          version?: number
        }
        Update: {
          amount_tendered_minor?: number
          create_payload_hash?: string | null
          created_at?: string
          created_by?: string
          customer_name?: string
          discount_minor?: number
          id?: string
          idempotency_key?: string
          items?: NonNullable<Json>
          organization_id?: string
          payment_method?: string
          register_id?: string
          register_session_id?: string
          sale_id?: string | null
          status?: string
          store_id?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "pos_cart_drafts_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pos_cart_drafts_register_fk"
            columns: ["organization_id", "register_id"]
            isOneToOne: false
            referencedRelation: "registers"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "pos_cart_drafts_sale_fk"
            columns: ["organization_id", "sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "pos_cart_drafts_session_fk"
            columns: ["organization_id", "register_session_id"]
            isOneToOne: false
            referencedRelation: "register_sessions"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "pos_cart_drafts_store_fk"
            columns: ["organization_id", "store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      product_barcodes: {
        Row: {
          barcode: string
          barcode_type: string
          created_at: string
          id: string
          organization_id: string
          product_id: string | null
          updated_at: string
          variant_id: string | null
        }
        ComputedFields: never
        Insert: {
          barcode: string
          barcode_type?: string
          created_at?: string
          id?: string
          organization_id: string
          product_id?: string | null
          updated_at?: string
          variant_id?: string | null
        }
        Update: {
          barcode?: string
          barcode_type?: string
          created_at?: string
          id?: string
          organization_id?: string
          product_id?: string | null
          updated_at?: string
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "product_barcodes_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_barcodes_product_fk"
            columns: ["organization_id", "product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "product_barcodes_product_fk"
            columns: ["organization_id", "product_id"]
            isOneToOne: false
            referencedRelation: "storefront_products"
            referencedColumns: ["organization_id", "product_id"]
          },
          {
            foreignKeyName: "product_barcodes_variant_fk"
            columns: ["organization_id", "variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      product_images: {
        Row: {
          created_at: string
          id: string
          is_primary: boolean
          media_id: string | null
          organization_id: string
          product_id: string
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_primary?: boolean
          media_id?: string | null
          organization_id: string
          product_id: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_primary?: boolean
          media_id?: string | null
          organization_id?: string
          product_id?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_images_media_fk"
            columns: ["organization_id", "media_id"]
            isOneToOne: false
            referencedRelation: "media_assets"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "product_images_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_images_product_fk"
            columns: ["organization_id", "product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "product_images_product_fk"
            columns: ["organization_id", "product_id"]
            isOneToOne: false
            referencedRelation: "storefront_products"
            referencedColumns: ["organization_id", "product_id"]
          },
        ]
      }
      product_prices: {
        Row: {
          compare_at_minor: number | null
          cost_minor: number | null
          created_at: string
          currency: string
          id: string
          organization_id: string
          price_minor: number
          product_id: string | null
          store_id: string | null
          updated_at: string
          valid_from: string
          valid_until: string | null
          variant_id: string | null
        }
        ComputedFields: never
        Insert: {
          compare_at_minor?: number | null
          cost_minor?: number | null
          created_at?: string
          currency?: string
          id?: string
          organization_id: string
          price_minor: number
          product_id?: string | null
          store_id?: string | null
          updated_at?: string
          valid_from?: string
          valid_until?: string | null
          variant_id?: string | null
        }
        Update: {
          compare_at_minor?: number | null
          cost_minor?: number | null
          created_at?: string
          currency?: string
          id?: string
          organization_id?: string
          price_minor?: number
          product_id?: string | null
          store_id?: string | null
          updated_at?: string
          valid_from?: string
          valid_until?: string | null
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "product_prices_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_prices_product_fk"
            columns: ["organization_id", "product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "product_prices_product_fk"
            columns: ["organization_id", "product_id"]
            isOneToOne: false
            referencedRelation: "storefront_products"
            referencedColumns: ["organization_id", "product_id"]
          },
          {
            foreignKeyName: "product_prices_store_fk"
            columns: ["organization_id", "store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "product_prices_variant_fk"
            columns: ["organization_id", "variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      product_variants: {
        Row: {
          attributes: NonNullable<Json>
          created_at: string
          id: string
          is_active: boolean
          name: string
          organization_id: string
          product_id: string
          sku: string
          unit: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          attributes?: NonNullable<Json>
          created_at?: string
          id?: string
          is_active?: boolean
          name: string
          organization_id: string
          product_id: string
          sku: string
          unit?: string
          updated_at?: string
          version?: number
        }
        Update: {
          attributes?: NonNullable<Json>
          created_at?: string
          id?: string
          is_active?: boolean
          name?: string
          organization_id?: string
          product_id?: string
          sku?: string
          unit?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "product_variants_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_variants_product_fk"
            columns: ["organization_id", "product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "product_variants_product_fk"
            columns: ["organization_id", "product_id"]
            isOneToOne: false
            referencedRelation: "storefront_products"
            referencedColumns: ["organization_id", "product_id"]
          },
        ]
      }
      products: {
        Row: {
          allow_negative_stock: boolean
          allow_offline_sale: boolean
          barcode: string | null
          brand_id: string | null
          category: string | null
          category_id: string | null
          cost_price_minor: number
          created_at: string
          deleted_at: string | null
          demo_population_batch_id: string | null
          description: string | null
          id: string
          is_active: boolean
          is_demo: boolean
          is_public: boolean
          metadata: NonNullable<Json>
          name: string
          organization_id: string
          product_type: string
          sku: string
          tax_bps: number
          tax_bps_override: number | null
          track_stock: boolean
          unit: string
          unit_price_minor: number
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          allow_negative_stock?: boolean
          allow_offline_sale?: boolean
          barcode?: string | null
          brand_id?: string | null
          category?: string | null
          category_id?: string | null
          cost_price_minor?: number
          created_at?: string
          deleted_at?: string | null
          demo_population_batch_id?: string | null
          description?: string | null
          id?: string
          is_active?: boolean
          is_demo?: boolean
          is_public?: boolean
          metadata?: NonNullable<Json>
          name: string
          organization_id: string
          product_type?: string
          sku: string
          tax_bps?: number
          tax_bps_override?: number | null
          track_stock?: boolean
          unit?: string
          unit_price_minor?: number
          updated_at?: string
          version?: number
        }
        Update: {
          allow_negative_stock?: boolean
          allow_offline_sale?: boolean
          barcode?: string | null
          brand_id?: string | null
          category?: string | null
          category_id?: string | null
          cost_price_minor?: number
          created_at?: string
          deleted_at?: string | null
          demo_population_batch_id?: string | null
          description?: string | null
          id?: string
          is_active?: boolean
          is_demo?: boolean
          is_public?: boolean
          metadata?: NonNullable<Json>
          name?: string
          organization_id?: string
          product_type?: string
          sku?: string
          tax_bps?: number
          tax_bps_override?: number | null
          track_stock?: boolean
          unit?: string
          unit_price_minor?: number
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "products_brand_fk"
            columns: ["organization_id", "brand_id"]
            isOneToOne: false
            referencedRelation: "brands"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "products_category_fk"
            columns: ["organization_id", "category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "products_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      promotions: {
        Row: {
          conditions: NonNullable<Json>
          created_at: string
          ends_at: string | null
          id: string
          is_active: boolean
          name: string
          organization_id: string
          percentage: number | null
          promotion_type: string
          starts_at: string | null
          updated_at: string
          value_minor: number | null
        }
        ComputedFields: never
        Insert: {
          conditions?: NonNullable<Json>
          created_at?: string
          ends_at?: string | null
          id?: string
          is_active?: boolean
          name: string
          organization_id: string
          percentage?: number | null
          promotion_type: string
          starts_at?: string | null
          updated_at?: string
          value_minor?: number | null
        }
        Update: {
          conditions?: NonNullable<Json>
          created_at?: string
          ends_at?: string | null
          id?: string
          is_active?: boolean
          name?: string
          organization_id?: string
          percentage?: number | null
          promotion_type?: string
          starts_at?: string | null
          updated_at?: string
          value_minor?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "promotions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      purchase_order_lines: {
        Row: {
          created_at: string
          demo_population_batch_id: string | null
          description_snapshot: string
          id: string
          is_demo: boolean
          organization_id: string
          product_id: string
          purchase_order_id: string
          quantity_ordered: number
          quantity_received: number
          sku_snapshot: string | null
          tax_rate: number
          unit_cost_minor: number
          updated_at: string
          variant_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          demo_population_batch_id?: string | null
          description_snapshot: string
          id?: string
          is_demo?: boolean
          organization_id: string
          product_id: string
          purchase_order_id: string
          quantity_ordered: number
          quantity_received?: number
          sku_snapshot?: string | null
          tax_rate?: number
          unit_cost_minor: number
          updated_at?: string
          variant_id?: string | null
        }
        Update: {
          created_at?: string
          demo_population_batch_id?: string | null
          description_snapshot?: string
          id?: string
          is_demo?: boolean
          organization_id?: string
          product_id?: string
          purchase_order_id?: string
          quantity_ordered?: number
          quantity_received?: number
          sku_snapshot?: string | null
          tax_rate?: number
          unit_cost_minor?: number
          updated_at?: string
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "purchase_lines_order_fk"
            columns: ["organization_id", "purchase_order_id"]
            isOneToOne: false
            referencedRelation: "purchase_orders"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "purchase_lines_product_fk"
            columns: ["organization_id", "product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "purchase_lines_product_fk"
            columns: ["organization_id", "product_id"]
            isOneToOne: false
            referencedRelation: "storefront_products"
            referencedColumns: ["organization_id", "product_id"]
          },
          {
            foreignKeyName: "purchase_lines_variant_fk"
            columns: ["organization_id", "variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "purchase_order_lines_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      purchase_orders: {
        Row: {
          cancelled_at: string | null
          cancelled_by: string | null
          cancellation_reason: string | null
          created_at: string
          created_by: string
          currency: string
          demo_population_batch_id: string | null
          expected_at: string | null
          id: string
          is_demo: boolean
          notes: string | null
          order_number: string
          ordered_at: string | null
          organization_id: string
          status: string
          store_id: string | null
          subtotal_minor: number
          supplier_id: string
          tax_minor: number
          total_minor: number
          updated_at: string
          warehouse_id: string | null
        }
        ComputedFields: never
        Insert: {
          cancelled_at?: string | null
          cancelled_by?: string | null
          cancellation_reason?: string | null
          created_at?: string
          created_by: string
          currency?: string
          demo_population_batch_id?: string | null
          expected_at?: string | null
          id?: string
          is_demo?: boolean
          notes?: string | null
          order_number: string
          ordered_at?: string | null
          organization_id: string
          status?: string
          store_id?: string | null
          subtotal_minor?: number
          supplier_id: string
          tax_minor?: number
          total_minor?: number
          updated_at?: string
          warehouse_id?: string | null
        }
        Update: {
          cancelled_at?: string | null
          cancelled_by?: string | null
          cancellation_reason?: string | null
          created_at?: string
          created_by?: string
          currency?: string
          demo_population_batch_id?: string | null
          expected_at?: string | null
          id?: string
          is_demo?: boolean
          notes?: string | null
          order_number?: string
          ordered_at?: string | null
          organization_id?: string
          status?: string
          store_id?: string | null
          subtotal_minor?: number
          supplier_id?: string
          tax_minor?: number
          total_minor?: number
          updated_at?: string
          warehouse_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "purchase_orders_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_orders_store_fk"
            columns: ["organization_id", "store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "purchase_orders_supplier_fk"
            columns: ["organization_id", "supplier_id"]
            isOneToOne: false
            referencedRelation: "suppliers"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "purchase_orders_warehouse_fk"
            columns: ["organization_id", "warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      receipts: {
        Row: {
          bucket_id: string
          created_at: string
          id: string
          issued_at: string
          mime_type: string | null
          object_path: string | null
          organization_id: string
          receipt_number: string
          sale_id: string
          sha256: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          bucket_id?: string
          created_at?: string
          id?: string
          issued_at?: string
          mime_type?: string | null
          object_path?: string | null
          organization_id: string
          receipt_number: string
          sale_id: string
          sha256?: string | null
          updated_at?: string
        }
        Update: {
          bucket_id?: string
          created_at?: string
          id?: string
          issued_at?: string
          mime_type?: string | null
          object_path?: string | null
          organization_id?: string
          receipt_number?: string
          sale_id?: string
          sha256?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "receipts_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "receipts_sale_fk"
            columns: ["organization_id", "sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      refund_lines: {
        Row: {
          amount_minor: number
          created_at: string
          id: string
          organization_id: string
          quantity: number
          refund_id: string
          sale_line_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount_minor: number
          created_at?: string
          id?: string
          organization_id: string
          quantity: number
          refund_id: string
          sale_line_id: string
          updated_at?: string
        }
        Update: {
          amount_minor?: number
          created_at?: string
          id?: string
          organization_id?: string
          quantity?: number
          refund_id?: string
          sale_line_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "refund_lines_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "refund_lines_refund_fk"
            columns: ["organization_id", "refund_id"]
            isOneToOne: false
            referencedRelation: "refunds"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "refund_lines_sale_line_fk"
            columns: ["organization_id", "sale_line_id"]
            isOneToOne: false
            referencedRelation: "sale_lines"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      refunds: {
        Row: {
          created_at: string
          created_by: string
          currency: string
          id: string
          organization_id: string
          reason: string | null
          refund_number: string
          sale_id: string
          status: string
          total_minor: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          currency?: string
          id?: string
          organization_id: string
          reason?: string | null
          refund_number: string
          sale_id: string
          status?: string
          total_minor: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string
          currency?: string
          id?: string
          organization_id?: string
          reason?: string | null
          refund_number?: string
          sale_id?: string
          status?: string
          total_minor?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "refunds_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "refunds_sale_fk"
            columns: ["organization_id", "sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      register_sessions: {
        Row: {
          closed_at: string | null
          closed_by: string | null
          closing_cash_minor: number | null
          created_at: string
          currency: string
          device_id: string | null
          expected_cash_minor: number | null
          id: string
          opened_at: string
          opened_by: string
          opening_cash_minor: number
          organization_id: string
          register_id: string
          status: string
          store_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          closed_at?: string | null
          closed_by?: string | null
          closing_cash_minor?: number | null
          created_at?: string
          currency?: string
          device_id?: string | null
          expected_cash_minor?: number | null
          id?: string
          opened_at?: string
          opened_by: string
          opening_cash_minor?: number
          organization_id: string
          register_id: string
          status?: string
          store_id: string
          updated_at?: string
        }
        Update: {
          closed_at?: string | null
          closed_by?: string | null
          closing_cash_minor?: number | null
          created_at?: string
          currency?: string
          device_id?: string | null
          expected_cash_minor?: number | null
          id?: string
          opened_at?: string
          opened_by?: string
          opening_cash_minor?: number
          organization_id?: string
          register_id?: string
          status?: string
          store_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "register_sessions_device_fk"
            columns: ["organization_id", "device_id"]
            isOneToOne: false
            referencedRelation: "devices"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "register_sessions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "register_sessions_register_fk"
            columns: ["organization_id", "register_id"]
            isOneToOne: false
            referencedRelation: "registers"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "register_sessions_store_fk"
            columns: ["organization_id", "store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      registers: {
        Row: {
          code: string
          created_at: string
          id: string
          name: string
          organization_id: string
          settings: NonNullable<Json>
          status: string
          store_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string
          id?: string
          name: string
          organization_id: string
          settings?: NonNullable<Json>
          status?: string
          store_id: string
          updated_at?: string
        }
        Update: {
          code?: string
          created_at?: string
          id?: string
          name?: string
          organization_id?: string
          settings?: NonNullable<Json>
          status?: string
          store_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "registers_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "registers_store_fk"
            columns: ["organization_id", "store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      returns: {
        Row: {
          approved_by: string | null
          created_at: string
          created_by: string
          id: string
          organization_id: string
          reason: string
          refund_amount_minor: number
          source_id: string
          source_type: string
          status: string
        }
        ComputedFields: never
        Insert: {
          approved_by?: string | null
          created_at?: string
          created_by: string
          id?: string
          organization_id: string
          reason: string
          refund_amount_minor?: number
          source_id: string
          source_type: string
          status: string
        }
        Update: {
          approved_by?: string | null
          created_at?: string
          created_by?: string
          id?: string
          organization_id?: string
          reason?: string
          refund_amount_minor?: number
          source_id?: string
          source_type?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "returns_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      role_permissions: {
        Row: {
          allowed: boolean
          created_at: string
          id: string
          organization_id: string
          permission_key: string
          role_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          allowed?: boolean
          created_at?: string
          id?: string
          organization_id: string
          permission_key: string
          role_id: string
          updated_at?: string
        }
        Update: {
          allowed?: boolean
          created_at?: string
          id?: string
          organization_id?: string
          permission_key?: string
          role_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "role_permissions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "role_permissions_permission_fk"
            columns: ["permission_key"]
            isOneToOne: false
            referencedRelation: "permissions"
            referencedColumns: ["permission_key"]
          },
          {
            foreignKeyName: "role_permissions_role_fk"
            columns: ["organization_id", "role_id"]
            isOneToOne: false
            referencedRelation: "roles"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      roles: {
        Row: {
          created_at: string
          description: string | null
          id: string
          is_system: boolean
          name: string
          organization_id: string
          role_key: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          is_system?: boolean
          name: string
          organization_id: string
          role_key: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          is_system?: boolean
          name?: string
          organization_id?: string
          role_key?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "roles_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      sale_lines: {
        Row: {
          created_at: string
          discount_minor: number
          id: string
          line_total_minor: number
          metadata: NonNullable<Json>
          name_snapshot: string
          organization_id: string
          product_id: string | null
          quantity: number
          sale_id: string
          sku_snapshot: string | null
          tax_minor: number
          tax_rate_snapshot: number
          unit_price_minor: number
          updated_at: string
          variant_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          discount_minor?: number
          id?: string
          line_total_minor: number
          metadata?: NonNullable<Json>
          name_snapshot: string
          organization_id: string
          product_id?: string | null
          quantity: number
          sale_id: string
          sku_snapshot?: string | null
          tax_minor?: number
          tax_rate_snapshot?: number
          unit_price_minor: number
          updated_at?: string
          variant_id?: string | null
        }
        Update: {
          created_at?: string
          discount_minor?: number
          id?: string
          line_total_minor?: number
          metadata?: NonNullable<Json>
          name_snapshot?: string
          organization_id?: string
          product_id?: string | null
          quantity?: number
          sale_id?: string
          sku_snapshot?: string | null
          tax_minor?: number
          tax_rate_snapshot?: number
          unit_price_minor?: number
          updated_at?: string
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sale_lines_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sale_lines_product_fk"
            columns: ["organization_id", "product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "sale_lines_product_fk"
            columns: ["organization_id", "product_id"]
            isOneToOne: false
            referencedRelation: "storefront_products"
            referencedColumns: ["organization_id", "product_id"]
          },
          {
            foreignKeyName: "sale_lines_sale_fk"
            columns: ["organization_id", "sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "sale_lines_variant_fk"
            columns: ["organization_id", "variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      sales: {
        Row: {
          channel: string
          created_at: string
          created_by: string
          currency: string
          customer_id: string | null
          customer_snapshot: NonNullable<Json>
          discount_minor: number
          finalized_at: string | null
          id: string
          idempotency_key: string
          notes: string | null
          organization_id: string
          register_id: string | null
          register_session_id: string | null
          sale_number: string
          status: string
          store_id: string
          subtotal_minor: number
          tax_minor: number
          total_minor: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          channel?: string
          created_at?: string
          created_by: string
          currency?: string
          customer_id?: string | null
          customer_snapshot?: NonNullable<Json>
          discount_minor?: number
          finalized_at?: string | null
          id?: string
          idempotency_key: string
          notes?: string | null
          organization_id: string
          register_id?: string | null
          register_session_id?: string | null
          sale_number: string
          status?: string
          store_id: string
          subtotal_minor?: number
          tax_minor?: number
          total_minor?: number
          updated_at?: string
        }
        Update: {
          channel?: string
          created_at?: string
          created_by?: string
          currency?: string
          customer_id?: string | null
          customer_snapshot?: NonNullable<Json>
          discount_minor?: number
          finalized_at?: string | null
          id?: string
          idempotency_key?: string
          notes?: string | null
          organization_id?: string
          register_id?: string | null
          register_session_id?: string | null
          sale_number?: string
          status?: string
          store_id?: string
          subtotal_minor?: number
          tax_minor?: number
          total_minor?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "sales_customer_fk"
            columns: ["organization_id", "customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "sales_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_register_fk"
            columns: ["organization_id", "register_id"]
            isOneToOne: false
            referencedRelation: "registers"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "sales_session_fk"
            columns: ["organization_id", "register_session_id"]
            isOneToOne: false
            referencedRelation: "register_sessions"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "sales_store_fk"
            columns: ["organization_id", "store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      schema_versions: {
        Row: {
          applied_at: string
          checksum: string | null
          description: string | null
          version: string
        }
        ComputedFields: never
        Insert: {
          applied_at?: string
          checksum?: string | null
          description?: string | null
          version: string
        }
        Update: {
          applied_at?: string
          checksum?: string | null
          description?: string | null
          version?: string
        }
        Relationships: []
      }
      shipping_methods: {
        Row: {
          code: string
          created_at: string
          currency: string
          id: string
          is_active: boolean
          name: string
          organization_id: string
          price_minor: number
          settings: NonNullable<Json>
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string
          currency?: string
          id?: string
          is_active?: boolean
          name: string
          organization_id: string
          price_minor?: number
          settings?: NonNullable<Json>
          updated_at?: string
        }
        Update: {
          code?: string
          created_at?: string
          currency?: string
          id?: string
          is_active?: boolean
          name?: string
          organization_id?: string
          price_minor?: number
          settings?: NonNullable<Json>
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "shipping_methods_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      stock_balances: {
        Row: {
          created_at: string
          demo_population_batch_id: string | null
          id: string
          is_demo: boolean
          organization_id: string
          product_id: string
          quantity_available: number | null
          quantity_on_hand: number
          quantity_reserved: number
          updated_at: string
          variant_id: string | null
          warehouse_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          demo_population_batch_id?: string | null
          id?: string
          is_demo?: boolean
          organization_id: string
          product_id: string
          quantity_available?: never
          quantity_on_hand?: number
          quantity_reserved?: number
          updated_at?: string
          variant_id?: string | null
          warehouse_id: string
        }
        Update: {
          created_at?: string
          demo_population_batch_id?: string | null
          id?: string
          is_demo?: boolean
          organization_id?: string
          product_id?: string
          quantity_available?: never
          quantity_on_hand?: number
          quantity_reserved?: number
          updated_at?: string
          variant_id?: string | null
          warehouse_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "stock_balances_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_balances_product_fk"
            columns: ["organization_id", "product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "stock_balances_product_fk"
            columns: ["organization_id", "product_id"]
            isOneToOne: false
            referencedRelation: "storefront_products"
            referencedColumns: ["organization_id", "product_id"]
          },
          {
            foreignKeyName: "stock_balances_variant_fk"
            columns: ["organization_id", "variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "stock_balances_warehouse_fk"
            columns: ["organization_id", "warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      stock_count_lines: {
        Row: {
          count_note: string | null
          counted_at: string | null
          counted_by: string | null
          counted_quantity: number | null
          created_at: string
          expected_quantity: number
          id: string
          organization_id: string
          product_id: string
          product_name_snapshot: string | null
          product_sku_snapshot: string | null
          stock_count_id: string
          unit_snapshot: string | null
          updated_at: string
          variant_id: string | null
          variant_name_snapshot: string | null
          variant_sku_snapshot: string | null
        }
        ComputedFields: never
        Insert: {
          count_note?: string | null
          counted_at?: string | null
          counted_by?: string | null
          counted_quantity?: number | null
          created_at?: string
          expected_quantity: number
          id?: string
          organization_id: string
          product_id: string
          product_name_snapshot?: string | null
          product_sku_snapshot?: string | null
          stock_count_id: string
          unit_snapshot?: string | null
          updated_at?: string
          variant_id?: string | null
          variant_name_snapshot?: string | null
          variant_sku_snapshot?: string | null
        }
        Update: {
          count_note?: string | null
          counted_at?: string | null
          counted_by?: string | null
          counted_quantity?: number | null
          created_at?: string
          expected_quantity?: number
          id?: string
          organization_id?: string
          product_id?: string
          product_name_snapshot?: string | null
          product_sku_snapshot?: string | null
          stock_count_id?: string
          unit_snapshot?: string | null
          updated_at?: string
          variant_id?: string | null
          variant_name_snapshot?: string | null
          variant_sku_snapshot?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "stock_count_lines_count_fk"
            columns: ["organization_id", "stock_count_id"]
            isOneToOne: false
            referencedRelation: "stock_counts"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "stock_count_lines_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_count_lines_product_fk"
            columns: ["organization_id", "product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "stock_count_lines_product_fk"
            columns: ["organization_id", "product_id"]
            isOneToOne: false
            referencedRelation: "storefront_products"
            referencedColumns: ["organization_id", "product_id"]
          },
          {
            foreignKeyName: "stock_count_lines_variant_fk"
            columns: ["organization_id", "variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      stock_counts: {
        Row: {
          cancel_reason: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          completed_at: string | null
          completed_by: string | null
          count_number: string
          created_at: string
          final_result: Json | null
          id: string
          idempotency_key: string | null
          notes: string | null
          organization_id: string
          payload_hash: string | null
          snapshot_at: string | null
          started_at: string
          started_by: string
          status: string
          updated_at: string
          warehouse_id: string
        }
        ComputedFields: never
        Insert: {
          cancel_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          completed_at?: string | null
          completed_by?: string | null
          count_number: string
          created_at?: string
          final_result?: Json | null
          id?: string
          idempotency_key?: string | null
          notes?: string | null
          organization_id: string
          payload_hash?: string | null
          snapshot_at?: string | null
          started_at?: string
          started_by: string
          status?: string
          updated_at?: string
          warehouse_id: string
        }
        Update: {
          cancel_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          completed_at?: string | null
          completed_by?: string | null
          count_number?: string
          created_at?: string
          final_result?: Json | null
          id?: string
          idempotency_key?: string | null
          notes?: string | null
          organization_id?: string
          payload_hash?: string | null
          snapshot_at?: string | null
          started_at?: string
          started_by?: string
          status?: string
          updated_at?: string
          warehouse_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "stock_counts_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_counts_warehouse_fk"
            columns: ["organization_id", "warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      stock_movements: {
        Row: {
          actor_uid: string
          created_at: string
          currency: string
          demo_population_batch_id: string | null
          id: string
          idempotency_key: string
          is_demo: boolean
          movement_type: string
          occurred_at: string
          organization_id: string
          product_id: string
          quantity_delta: number
          source_id: string | null
          source_type: string | null
          unit_cost_minor: number | null
          updated_at: string
          variant_id: string | null
          warehouse_id: string
        }
        ComputedFields: never
        Insert: {
          actor_uid: string
          created_at?: string
          currency?: string
          demo_population_batch_id?: string | null
          id?: string
          idempotency_key: string
          is_demo?: boolean
          movement_type: string
          occurred_at?: string
          organization_id: string
          product_id: string
          quantity_delta: number
          source_id?: string | null
          source_type?: string | null
          unit_cost_minor?: number | null
          updated_at?: string
          variant_id?: string | null
          warehouse_id: string
        }
        Update: {
          actor_uid?: string
          created_at?: string
          currency?: string
          demo_population_batch_id?: string | null
          id?: string
          idempotency_key?: string
          is_demo?: boolean
          movement_type?: string
          occurred_at?: string
          organization_id?: string
          product_id?: string
          quantity_delta?: number
          source_id?: string | null
          source_type?: string | null
          unit_cost_minor?: number | null
          updated_at?: string
          variant_id?: string | null
          warehouse_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "stock_movements_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_product_fk"
            columns: ["organization_id", "product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "stock_movements_product_fk"
            columns: ["organization_id", "product_id"]
            isOneToOne: false
            referencedRelation: "storefront_products"
            referencedColumns: ["organization_id", "product_id"]
          },
          {
            foreignKeyName: "stock_movements_variant_fk"
            columns: ["organization_id", "variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "stock_movements_warehouse_fk"
            columns: ["organization_id", "warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      stock_reservations: {
        Row: {
          created_at: string
          demo_population_batch_id: string | null
          expires_at: string | null
          id: string
          is_demo: boolean
          organization_id: string
          product_id: string
          quantity: number
          source_id: string
          source_type: string
          status: string
          updated_at: string
          variant_id: string | null
          warehouse_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          demo_population_batch_id?: string | null
          expires_at?: string | null
          id?: string
          is_demo?: boolean
          organization_id: string
          product_id: string
          quantity: number
          source_id: string
          source_type: string
          status?: string
          updated_at?: string
          variant_id?: string | null
          warehouse_id: string
        }
        Update: {
          created_at?: string
          demo_population_batch_id?: string | null
          expires_at?: string | null
          id?: string
          is_demo?: boolean
          organization_id?: string
          product_id?: string
          quantity?: number
          source_id?: string
          source_type?: string
          status?: string
          updated_at?: string
          variant_id?: string | null
          warehouse_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "stock_reservations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_reservations_product_fk"
            columns: ["organization_id", "product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "stock_reservations_product_fk"
            columns: ["organization_id", "product_id"]
            isOneToOne: false
            referencedRelation: "storefront_products"
            referencedColumns: ["organization_id", "product_id"]
          },
          {
            foreignKeyName: "stock_reservations_variant_fk"
            columns: ["organization_id", "variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "stock_reservations_warehouse_fk"
            columns: ["organization_id", "warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      stock_transfers: {
        Row: {
          created_at: string
          created_by: string
          demo_population_batch_id: string | null
          from_warehouse_id: string
          id: string
          is_demo: boolean
          organization_id: string
          received_at: string | null
          shipped_at: string | null
          status: string
          to_warehouse_id: string
          transfer_number: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          demo_population_batch_id?: string | null
          from_warehouse_id: string
          id?: string
          is_demo?: boolean
          organization_id: string
          received_at?: string | null
          shipped_at?: string | null
          status?: string
          to_warehouse_id: string
          transfer_number: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string
          demo_population_batch_id?: string | null
          from_warehouse_id?: string
          id?: string
          is_demo?: boolean
          organization_id?: string
          received_at?: string | null
          shipped_at?: string | null
          status?: string
          to_warehouse_id?: string
          transfer_number?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "stock_transfers_from_fk"
            columns: ["organization_id", "from_warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "stock_transfers_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_transfers_to_fk"
            columns: ["organization_id", "to_warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      stores: {
        Row: {
          address: NonNullable<Json>
          code: string
          created_at: string
          currency: string
          deleted_at: string | null
          email: string | null
          id: string
          name: string
          organization_id: string
          phone: string | null
          status: string
          timezone: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          address?: NonNullable<Json>
          code: string
          created_at?: string
          currency?: string
          deleted_at?: string | null
          email?: string | null
          id?: string
          name: string
          organization_id: string
          phone?: string | null
          status?: string
          timezone?: string
          updated_at?: string
        }
        Update: {
          address?: NonNullable<Json>
          code?: string
          created_at?: string
          currency?: string
          deleted_at?: string | null
          email?: string | null
          id?: string
          name?: string
          organization_id?: string
          phone?: string | null
          status?: string
          timezone?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "stores_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      subscriptions: {
        Row: {
          created_at: string
          ends_at: string | null
          id: string
          organization_id: string
          plan_code: string
          provider: string | null
          provider_subscription_id: string | null
          starts_at: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          ends_at?: string | null
          id?: string
          organization_id: string
          plan_code?: string
          provider?: string | null
          provider_subscription_id?: string | null
          starts_at?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          ends_at?: string | null
          id?: string
          organization_id?: string
          plan_code?: string
          provider?: string | null
          provider_subscription_id?: string | null
          starts_at?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscriptions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      suppliers: {
        Row: {
          address: NonNullable<Json>
          code: string | null
          contact_name: string
          created_at: string
          demo_population_batch_id: string | null
          email: string | null
          id: string
          is_active: boolean
          is_demo: boolean
          name: string
          notes: string | null
          organization_id: string
          phone: string | null
          tax_number: string | null
          updated_at: string
          wilaya: string
        }
        ComputedFields: never
        Insert: {
          address?: NonNullable<Json>
          code?: string | null
          contact_name?: string
          created_at?: string
          demo_population_batch_id?: string | null
          email?: string | null
          id?: string
          is_active?: boolean
          is_demo?: boolean
          name: string
          notes?: string | null
          organization_id: string
          phone?: string | null
          tax_number?: string | null
          updated_at?: string
          wilaya?: string
        }
        Update: {
          address?: NonNullable<Json>
          code?: string | null
          contact_name?: string
          created_at?: string
          demo_population_batch_id?: string | null
          email?: string | null
          id?: string
          is_active?: boolean
          is_demo?: boolean
          name?: string
          notes?: string | null
          organization_id?: string
          phone?: string | null
          tax_number?: string | null
          updated_at?: string
          wilaya?: string
        }
        Relationships: [
          {
            foreignKeyName: "suppliers_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      sync_conflicts: {
        Row: {
          actor_uid: string | null
          created_at: string
          device_id: string | null
          entity_id: string
          entity_type: string
          id: string
          local_version: NonNullable<Json>
          organization_id: string
          remote_version: NonNullable<Json>
          resolution: Json | null
          resolved_at: string | null
          resolved_by: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          actor_uid?: string | null
          created_at?: string
          device_id?: string | null
          entity_id: string
          entity_type: string
          id?: string
          local_version: NonNullable<Json>
          organization_id: string
          remote_version: NonNullable<Json>
          resolution?: Json | null
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          actor_uid?: string | null
          created_at?: string
          device_id?: string | null
          entity_id?: string
          entity_type?: string
          id?: string
          local_version?: NonNullable<Json>
          organization_id?: string
          remote_version?: NonNullable<Json>
          resolution?: Json | null
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "sync_conflicts_device_fk"
            columns: ["organization_id", "device_id"]
            isOneToOne: false
            referencedRelation: "devices"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "sync_conflicts_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      sync_cursors: {
        Row: {
          consumer_id: string
          cursor_value: string
          organization_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          consumer_id: string
          cursor_value: string
          organization_id: string
          updated_at?: string
        }
        Update: {
          consumer_id?: string
          cursor_value?: string
          organization_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "sync_cursors_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      sync_devices: {
        Row: {
          created_at: string
          device_id: string
          id: string
          last_ack_sequence: number
          last_seen_at: string | null
          organization_id: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          device_id: string
          id?: string
          last_ack_sequence?: number
          last_seen_at?: string | null
          organization_id: string
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          device_id?: string
          id?: string
          last_ack_sequence?: number
          last_seen_at?: string | null
          organization_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "sync_devices_device_fk"
            columns: ["organization_id", "device_id"]
            isOneToOne: true
            referencedRelation: "devices"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "sync_devices_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      tax_rates: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          is_default: boolean
          is_inclusive: boolean
          name: string
          organization_id: string
          rate: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          is_default?: boolean
          is_inclusive?: boolean
          name: string
          organization_id: string
          rate: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          is_default?: boolean
          is_inclusive?: boolean
          name?: string
          organization_id?: string
          rate?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tax_rates_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      usage_counters: {
        Row: {
          counter_key: string
          created_at: string
          id: string
          organization_id: string
          period_start: string
          quantity: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          counter_key: string
          created_at?: string
          id?: string
          organization_id: string
          period_start: string
          quantity?: number
          updated_at?: string
        }
        Update: {
          counter_key?: string
          created_at?: string
          id?: string
          organization_id?: string
          period_start?: string
          quantity?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "usage_counters_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      warehouses: {
        Row: {
          address: NonNullable<Json>
          code: string
          created_at: string
          id: string
          is_default: boolean
          name: string
          organization_id: string
          status: string
          store_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          address?: NonNullable<Json>
          code: string
          created_at?: string
          id?: string
          is_default?: boolean
          name: string
          organization_id: string
          status?: string
          store_id?: string | null
          updated_at?: string
        }
        Update: {
          address?: NonNullable<Json>
          code?: string
          created_at?: string
          id?: string
          is_default?: boolean
          name?: string
          organization_id?: string
          status?: string
          store_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "warehouses_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "warehouses_store_fk"
            columns: ["organization_id", "store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      web_order_lines: {
        Row: {
          created_at: string
          demo_population_batch_id: string | null
          id: string
          is_demo: boolean
          line_total_minor: number
          name_snapshot: string
          order_id: string
          organization_id: string
          product_id: string | null
          quantity: number
          sku_snapshot: string | null
          tax_minor: number
          unit_price_minor: number
          updated_at: string
          variant_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          demo_population_batch_id?: string | null
          id?: string
          is_demo?: boolean
          line_total_minor: number
          name_snapshot: string
          order_id: string
          organization_id: string
          product_id?: string | null
          quantity: number
          sku_snapshot?: string | null
          tax_minor?: number
          unit_price_minor: number
          updated_at?: string
          variant_id?: string | null
        }
        Update: {
          created_at?: string
          demo_population_batch_id?: string | null
          id?: string
          is_demo?: boolean
          line_total_minor?: number
          name_snapshot?: string
          order_id?: string
          organization_id?: string
          product_id?: string | null
          quantity?: number
          sku_snapshot?: string | null
          tax_minor?: number
          unit_price_minor?: number
          updated_at?: string
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "web_order_lines_order_fk"
            columns: ["organization_id", "order_id"]
            isOneToOne: false
            referencedRelation: "web_orders"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "web_order_lines_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "web_order_lines_product_fk"
            columns: ["organization_id", "product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "web_order_lines_product_fk"
            columns: ["organization_id", "product_id"]
            isOneToOne: false
            referencedRelation: "storefront_products"
            referencedColumns: ["organization_id", "product_id"]
          },
          {
            foreignKeyName: "web_order_lines_variant_fk"
            columns: ["organization_id", "variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      web_order_tracking_events: {
        Row: {
          actor_uid: string | null
          delivery_status: string
          demo_population_batch_id: string | null
          description: string
          event_type: string
          id: string
          is_customer_visible: boolean
          is_demo: boolean
          location_label: string | null
          occurred_at: string
          order_id: string
          order_status: string
          organization_id: string
        }
        ComputedFields: never
        Insert: {
          actor_uid?: string | null
          delivery_status: string
          demo_population_batch_id?: string | null
          description: string
          event_type: string
          id?: string
          is_customer_visible?: boolean
          is_demo?: boolean
          location_label?: string | null
          occurred_at?: string
          order_id: string
          order_status: string
          organization_id: string
        }
        Update: {
          actor_uid?: string | null
          delivery_status?: string
          demo_population_batch_id?: string | null
          description?: string
          event_type?: string
          id?: string
          is_customer_visible?: boolean
          is_demo?: boolean
          location_label?: string | null
          occurred_at?: string
          order_id?: string
          order_status?: string
          organization_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "web_order_tracking_events_order_fk"
            columns: ["organization_id", "order_id"]
            isOneToOne: false
            referencedRelation: "web_orders"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      web_orders: {
        Row: {
          address_id: string | null
          address_snapshot: NonNullable<Json>
          assigned_courier_uid: string | null
          created_at: string
          currency: string
          customer_id: string | null
          customer_snapshot: NonNullable<Json>
          customer_uid: string | null
          delivery_fee_minor: number
          delivery_status: string
          demo_population_batch_id: string | null
          discount_minor: number
          fulfillment_mode: string | null
          id: string
          idempotency_key: string
          is_demo: boolean
          order_number: string
          organization_id: string
          payment_status: string
          requires_invoice: boolean
          shipping_minor: number
          shipping_snapshot: NonNullable<Json>
          status: string
          store_id: string | null
          subtotal_minor: number
          tax_minor: number
          total_minor: number
          tracking_token_hash: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          address_id?: string | null
          address_snapshot?: NonNullable<Json>
          assigned_courier_uid?: string | null
          created_at?: string
          currency?: string
          customer_id?: string | null
          customer_snapshot?: NonNullable<Json>
          customer_uid?: string | null
          delivery_fee_minor?: number
          delivery_status?: string
          demo_population_batch_id?: string | null
          discount_minor?: number
          fulfillment_mode?: string | null
          id?: string
          idempotency_key: string
          is_demo?: boolean
          order_number: string
          organization_id: string
          payment_status?: string
          requires_invoice?: boolean
          shipping_minor?: number
          shipping_snapshot?: NonNullable<Json>
          status?: string
          store_id?: string | null
          subtotal_minor?: number
          tax_minor?: number
          total_minor?: number
          tracking_token_hash?: string | null
          updated_at?: string
        }
        Update: {
          address_id?: string | null
          address_snapshot?: NonNullable<Json>
          assigned_courier_uid?: string | null
          created_at?: string
          currency?: string
          customer_id?: string | null
          customer_snapshot?: NonNullable<Json>
          customer_uid?: string | null
          delivery_fee_minor?: number
          delivery_status?: string
          demo_population_batch_id?: string | null
          discount_minor?: number
          fulfillment_mode?: string | null
          id?: string
          idempotency_key?: string
          is_demo?: boolean
          order_number?: string
          organization_id?: string
          payment_status?: string
          requires_invoice?: boolean
          shipping_minor?: number
          shipping_snapshot?: NonNullable<Json>
          status?: string
          store_id?: string | null
          subtotal_minor?: number
          tax_minor?: number
          total_minor?: number
          tracking_token_hash?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "web_orders_address_fk"
            columns: ["organization_id", "address_id"]
            isOneToOne: false
            referencedRelation: "customer_addresses"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "web_orders_customer_fk"
            columns: ["organization_id", "customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "web_orders_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "web_orders_store_fk"
            columns: ["organization_id", "store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
    }
    Views: {
      storefront_products: {
        Row: {
          brand_name: string | null
          category: string | null
          category_name: string | null
          created_at: string | null
          currency: string | null
          description: string | null
          name: string | null
          organization_id: string | null
          price_minor: number | null
          product_id: string | null
          sku: string | null
          unit: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "products_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      bootstrap_organization: {
        Args: {
          p_auth_user_id: string
          p_display_name?: string
          p_organization_name: string
        }
        Returns: Json
      }
      pos_add_customer_account_admin_by_email: {
        Args: { p_account_id: string; p_admin_email: string }
        Returns: Json
      }
      pos_assign_customer_account_admin_to_organization: {
        Args: { p_account_id: string; p_admin_email: string; p_organization_id: string }
        Returns: Json
      }
      pos_set_customer_account_admin_mode: {
        Args: { p_account_id: string; p_admin_mode: string }
        Returns: Json
      }
      pos_adjust_stock: { Args: { p_request: Json }; Returns: Json }
      pos_archive_organization: {
        Args: { p_confirmation_slug: string; p_organization_id: string }
        Returns: Json
      }
      pos_assign_organization_admin: {
        Args: { p_admin_email: string; p_organization_id: string }
        Returns: Json
      }
      pos_assign_organization_to_customer_account: {
        Args: { p_account_id: string; p_organization_id: string }
        Returns: Json
      }
      pos_assign_web_order_courier: {
        Args: { p_courier_uid: string; p_order_id: string }
        Returns: Json
      }
      pos_cancel_my_web_order: { Args: { p_order_id: string }; Returns: Json }
      pos_cancel_stock_count: { Args: { p_request: Json }; Returns: Json }
      pos_cleanup_demo_population: { Args: { p_request: Json }; Returns: Json }
      pos_cleanup_demo_products: { Args: { p_request: Json }; Returns: Json }
      pos_close_register_session: {
        Args: {
          p_closing_cash_minor: number
          p_organization_id: string
          p_session_id: string
        }
        Returns: Json
      }
      pos_create_account_organization: {
        Args: { p_account_id: string; p_organization_name: string }
        Returns: Json
      }
      pos_create_account_store: {
        Args: { p_account_id: string; p_store_name: string }
        Returns: Json
      }
      pos_create_store_register: {
        Args: { p_organization_id: string; p_store_id: string; p_register_name: string }
        Returns: Json
      }
      pos_create_customer_account: {
        Args: {
          p_admin_user_id: string
          p_max_organizations?: number
          p_name: string
        }
        Returns: Json
      }
      pos_create_customer_account_by_email: {
        Args: {
          p_admin_email: string
          p_max_organizations?: number
          p_name: string
        }
        Returns: Json
      }
      pos_create_demo_web_order: { Args: { p_request: Json }; Returns: Json }
      pos_create_organization: {
        Args: { p_organization_name: string }
        Returns: Json
      }
      pos_create_product: { Args: { p_request: Json }; Returns: Json }
      pos_create_purchase_order: { Args: { p_request: Json }; Returns: Json }
      pos_create_supplier: { Args: { p_request: Json }; Returns: Json }
      pos_update_supplier: { Args: { p_request: Json }; Returns: Json }
      pos_update_organization_member: { Args: { p_request: Json }; Returns: Json }
      pos_create_organization_invitation: { Args: { p_request: Json }; Returns: Json }
      pos_accept_organization_invitation: { Args: { p_token: string }; Returns: Json }
      pos_list_organization_invitations: { Args: { p_organization_id: string }; Returns: Json }
      pos_revoke_organization_invitation: { Args: { p_request: Json }; Returns: Json }
      pos_create_web_order: { Args: { p_request: Json }; Returns: Json }
      pos_record_cod_collection: {
        Args: {
          p_order_id: string
          p_amount_minor: number
          p_recipient_name: string
          p_otp: string
          p_signature_path: string
          p_device_id: string
          p_idempotency_key: string
        }
        Returns: Json
      }
      pos_reconcile_courier_cod: {
        Args: {
          p_organization_id: string
          p_store_id: string
          p_courier_uid: string
          p_handed_over_minor: number
          p_justification: string | null
          p_idempotency_key: string
        }
        Returns: Json
      }
      pos_finalize_sale: { Args: { p_request: Json }; Returns: Json }
      pos_finalize_sale_v1_internal: {
        Args: { p_request: Json }
        Returns: Json
      }
      pos_finalize_stock_count: { Args: { p_request: Json }; Returns: Json }
      pos_get_public_storefront: { Args: { p_slug: string }; Returns: Json }
      pos_import_demo_products: { Args: { p_request: Json }; Returns: Json }
      pos_is_system_owner: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      pos_list_admin_notifications: {
        Args: { p_limit?: number }
        Returns: Json
      }
      pos_list_cart_drafts: {
        Args: {
          p_organization_id: string
          p_register_id: string
          p_register_session_id: string
          p_store_id: string
        }
        Returns: Json
      }
      pos_list_customer_accounts_for_founder: {
        Args: Record<PropertyKey, never>
        Returns: {
          account_created_at: string
          account_id: string
          account_name: string
          account_status: string
          admin_count: number
          expires_at: string
          license_id: string
          license_status: string
          max_organizations: number
          organization_count: number
          starts_at: string
        }[]
      }
      pos_list_customer_accounts_for_founder_v2: {
        Args: Record<PropertyKey, never>
        Returns: {
          account_created_at: string
          account_id: string
          account_name: string
          account_status: string
          admin_count: number
          expires_at: string
          license_id: string
          license_status: string
          max_stores: number
          max_servers: number
          max_registers: number
          max_terminals: number
          organization_id: string | null
          organization_name: string | null
          starts_at: string
          store_count: number
        }[]
      }
      pos_list_demo_populations: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      pos_list_joinable_organizations: {
        Args: Record<PropertyKey, never>
        Returns: {
          id: string
          name: string
          slug: string
        }[]
      }
      pos_list_membership_requests: {
        Args: { p_status?: string }
        Returns: Json
      }
      pos_list_my_customer_account_admins: {
        Args: Record<PropertyKey, never>
        Returns: {
          account_id: string
          created_at: string
          display_name: string
          email: string
          status: string
          user_id: string
        }[]
      }
      pos_list_customer_account_admins: {
        Args: { p_account_id: string }
        Returns: {
          account_id: string
          user_id: string
          email: string
          display_name: string
          role: string
          organization_id: string | null
          organization_name: string | null
          status: string
          created_at: string
        }[]
      }
      pos_revoke_customer_account_admin: {
        Args: { p_account_id: string; p_organization_id?: string | null }
        Returns: Json
      }
      pos_list_my_membership_requests: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      pos_list_my_role_change_requests: {
        Args: Record<PropertyKey, never>
        Returns: {
          id: string
          organization_id: string
          organization_name: string
          previous_role: string
          reason: string
          requested_at: string
          requested_role: string
          reviewed_at: string
          status: string
        }[]
      }
      pos_list_my_web_orders: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      pos_list_org_role_change_requests: {
        Args: { p_organization_id: string; p_status?: string }
        Returns: {
          display_name: string
          id: string
          organization_id: string
          previous_role: string
          reason: string
          requested_at: string
          requested_role: string
          requester_email: string
          requester_uid: string
          status: string
        }[]
      }
      pos_list_platform_organization_members: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      pos_list_public_storefronts: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      pos_manage_customer_account_license: {
        Args: {
          p_account_id: string
          p_account_status: string
          p_expires_at: string | null
          p_license_status: string
          p_max_organizations: number
          p_starts_at: string
        }
        Returns: Json
      }
      pos_manage_customer_account_license_v2: {
        Args: {
          p_account_id: string
          p_account_status: string
          p_expires_at: string | null
          p_license_status: string
          p_max_stores: number
          p_max_servers: number
          p_max_registers: number
          p_max_terminals: number
          p_starts_at: string
        }
        Returns: Json
      }
      pos_mark_notification_read: {
        Args: { p_notification_id: string }
        Returns: boolean
      }
      pos_open_register_session: {
        Args: {
          p_opening_cash_minor: number
          p_organization_id: string
          p_register_id: string
          p_store_id: string
        }
        Returns: Json
      }
      pos_populate_demo_data: { Args: { p_request: Json }; Returns: Json }
      pos_assign_organization_member_by_email: {
        Args: { p_request: Json }
        Returns: Json
      }
      pos_platform_update_organization_member: {
        Args: { p_request: Json }
        Returns: Json
      }
      pos_preview_organization_merge: {
        Args: {
          p_source_organization_id: string
          p_target_organization_id: string
        }
        Returns: Json
      }
      pos_receive_purchase_order: { Args: { p_request: Json }; Returns: Json }
      pos_update_purchase_order: { Args: { p_request: Json }; Returns: Json }
      pos_cancel_purchase_order: { Args: { p_request: Json }; Returns: Json }
      pos_record_stock_count_line: { Args: { p_request: Json }; Returns: Json }
      pos_request_membership: {
        Args: { p_display_name?: string; p_organization_id: string }
        Returns: Json
      }
      pos_request_role_change: {
        Args: {
          p_organization_id: string
          p_reason?: string
          p_requested_role: string
        }
        Returns: Json
      }
      pos_restore_organization: {
        Args: { p_confirmation_slug: string; p_organization_id: string }
        Returns: Json
      }
      pos_review_membership_request: {
        Args: { p_decision: string; p_request_id: string; p_role?: string }
        Returns: Json
      }
      pos_review_role_change_request: {
        Args: { p_decision: string; p_request_id: string }
        Returns: Json
      }
      pos_save_cart_draft: { Args: { p_request: Json }; Returns: Json }
      pos_set_demo_checkout_enabled: {
        Args: { p_enabled: boolean; p_organization_id: string }
        Returns: Json
      }
      pos_set_public_storefront_enabled: {
        Args: { p_enabled: boolean; p_organization_id: string }
        Returns: Json
      }
      pos_get_shop_brand_settings: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      pos_update_shop_brand_settings: {
        Args: { p_organization_id: string; p_settings: Json }
        Returns: Json
      }
      pos_set_tax_configuration: { Args: { p_request: Json }; Returns: Json }
      pos_start_stock_count: { Args: { p_request: Json }; Returns: Json }
      pos_transition_cart_draft: {
        Args: {
          p_draft_id: string
          p_expected_version: number
          p_organization_id: string
          p_status: string
        }
        Returns: Json
      }
      pos_transition_web_delivery: {
        Args: {
          p_next_delivery_status: string
          p_note?: string
          p_order_id: string
        }
        Returns: Json
      }
      pos_transition_web_order: {
        Args: { p_next_status: string; p_note?: string; p_order_id: string }
        Returns: Json
      }
      pos_update_product: { Args: { p_request: Json }; Returns: Json }
      seed_demo_catalog: {
        Args: { p_actor_uid: string; p_organization_id: string }
        Returns: Json
      }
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
