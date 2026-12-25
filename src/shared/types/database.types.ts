
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "addresses": {
                  Row: {
                    "building_street": string,"created_at": string,"distance_km": number,"flat_floor": string,"id": string,"is_default": boolean,"is_deleted": boolean,"is_serviceable": boolean,"landmark": string | null,"lat": number,"lng": number,"pincode": string,"recipient_name": string,"service_zone_id": string | null,"tag": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "building_street": string,"created_at"?: string,"distance_km": number,"flat_floor": string,"id"?: string,"is_default"?: boolean,"is_deleted"?: boolean,"is_serviceable"?: boolean,"landmark"?: string | null,"lat": number,"lng": number,"pincode": string,"recipient_name": string,"service_zone_id"?: string | null,"tag"?: string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "building_street"?: string,"created_at"?: string,"distance_km"?: number,"flat_floor"?: string,"id"?: string,"is_default"?: boolean,"is_deleted"?: boolean,"is_serviceable"?: boolean,"landmark"?: string | null,"lat"?: number,"lng"?: number,"pincode"?: string,"recipient_name"?: string,"service_zone_id"?: string | null,"tag"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "addresses_service_zone_id_fkey"
      columns: ["service_zone_id"]
isOneToOne: false
      referencedRelation: "service_zones"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "addresses_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"automation_schedules": {
                  Row: {
                    "config_json": NonNullable<Json>,"interval_minutes": number | null,"is_enabled": boolean,"job_key": string,"last_completed_delivery_date": string | null,"last_error": string | null,"last_run_at": string | null,"last_status": string | null,"lock_token": string | null,"locked_until": string | null,"run_time_ist": string | null,"updated_at": string,"updated_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "config_json"?: NonNullable<Json>,"interval_minutes"?: number | null,"is_enabled"?: boolean,"job_key": string,"last_completed_delivery_date"?: string | null,"last_error"?: string | null,"last_run_at"?: string | null,"last_status"?: string | null,"lock_token"?: string | null,"locked_until"?: string | null,"run_time_ist"?: string | null,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Update: {
                    "config_json"?: NonNullable<Json>,"interval_minutes"?: number | null,"is_enabled"?: boolean,"job_key"?: string,"last_completed_delivery_date"?: string | null,"last_error"?: string | null,"last_run_at"?: string | null,"last_status"?: string | null,"lock_token"?: string | null,"locked_until"?: string | null,"run_time_ist"?: string | null,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "automation_schedules_updated_by_fkey"
      columns: ["updated_by"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"cms_and_settings": {
                  Row: {
                    "key": string,"updated_at": string,"updated_by": string | null,"value_json": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "key": string,"updated_at"?: string,"updated_by"?: string | null,"value_json": NonNullable<Json>
                  }
                  Update: {
                    "key"?: string,"updated_at"?: string,"updated_by"?: string | null,"value_json"?: NonNullable<Json>
                  }
                  Relationships: [
                    {
      foreignKeyName: "cms_and_settings_updated_by_fkey"
      columns: ["updated_by"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"delivery_fee_configs": {
                  Row: {
                    "applies_to": Database["public"]['Enums']["fee_scope_enum"],"base_fee_paise": number,"grace_buffer_km": number,"id": string,"mov_free_above_paise": number,"per_km_fee_paise": number,"pricing_mode": Database["public"]['Enums']["fee_mode_enum"],"slabs_json": NonNullable<Json>,"updated_at": string,"updated_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "applies_to": Database["public"]['Enums']["fee_scope_enum"],"base_fee_paise"?: number,"grace_buffer_km"?: number,"id"?: string,"mov_free_above_paise": number,"per_km_fee_paise"?: number,"pricing_mode": Database["public"]['Enums']["fee_mode_enum"],"slabs_json"?: NonNullable<Json>,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Update: {
                    "applies_to"?: Database["public"]['Enums']["fee_scope_enum"],"base_fee_paise"?: number,"grace_buffer_km"?: number,"id"?: string,"mov_free_above_paise"?: number,"per_km_fee_paise"?: number,"pricing_mode"?: Database["public"]['Enums']["fee_mode_enum"],"slabs_json"?: NonNullable<Json>,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "delivery_fee_configs_updated_by_fkey"
      columns: ["updated_by"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"delivery_slots": {
                  Row: {
                    "created_at": string,"cutoff_time": string | null,"express_modifier_paise": number,"express_modifier_type": Database["public"]['Enums']["express_mod_enum"],"id": string,"is_active": boolean,"is_express": boolean,"name": string,"slot_type": Database["public"]['Enums']["slot_type_enum"],"sort_order": number,"updated_at": string,"window_end": string,"window_start": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"cutoff_time"?: string | null,"express_modifier_paise"?: number,"express_modifier_type"?: Database["public"]['Enums']["express_mod_enum"],"id"?: string,"is_active"?: boolean,"is_express"?: boolean,"name": string,"slot_type": Database["public"]['Enums']["slot_type_enum"],"sort_order"?: number,"updated_at"?: string,"window_end": string,"window_start": string
                  }
                  Update: {
                    "created_at"?: string,"cutoff_time"?: string | null,"express_modifier_paise"?: number,"express_modifier_type"?: Database["public"]['Enums']["express_mod_enum"],"id"?: string,"is_active"?: boolean,"is_express"?: boolean,"name"?: string,"slot_type"?: Database["public"]['Enums']["slot_type_enum"],"sort_order"?: number,"updated_at"?: string,"window_end"?: string,"window_start"?: string
                  }
                  Relationships: [
                    
                  ]
                },"grievances": {
                  Row: {
                    "acknowledged_at": string,"customer_note": string,"id": string,"issue_category": string,"order_id": string | null,"recorded_copy_snapshot": NonNullable<Json>,"reference_number": string,"resolution_note": string | null,"resolved_at": string | null,"resolved_by": string | null,"status": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "acknowledged_at"?: string,"customer_note": string,"id"?: string,"issue_category": string,"order_id"?: string | null,"recorded_copy_snapshot": NonNullable<Json>,"reference_number": string,"resolution_note"?: string | null,"resolved_at"?: string | null,"resolved_by"?: string | null,"status"?: string,"user_id": string
                  }
                  Update: {
                    "acknowledged_at"?: string,"customer_note"?: string,"id"?: string,"issue_category"?: string,"order_id"?: string | null,"recorded_copy_snapshot"?: NonNullable<Json>,"reference_number"?: string,"resolution_note"?: string | null,"resolved_at"?: string | null,"resolved_by"?: string | null,"status"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "grievances_order_id_fkey"
      columns: ["order_id"]
isOneToOne: false
      referencedRelation: "orders"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grievances_resolved_by_fkey"
      columns: ["resolved_by"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grievances_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"invoice_counters": {
                  Row: {
                    "fy_code": string,"last_number": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "fy_code": string,"last_number"?: number,"updated_at"?: string
                  }
                  Update: {
                    "fy_code"?: string,"last_number"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"notification_campaigns": {
                  Row: {
                    "channel": string,"created_at": string,"created_by": string,"filter_json": NonNullable<Json>,"id": string,"is_enabled": boolean,"last_run_ist_date": string | null,"message_body": string,"name": string,"run_time_ist": string | null,"schedule_type": string,"scheduled_date": string | null,"template_name": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "channel": string,"created_at"?: string,"created_by": string,"filter_json": NonNullable<Json>,"id"?: string,"is_enabled"?: boolean,"last_run_ist_date"?: string | null,"message_body": string,"name": string,"run_time_ist"?: string | null,"schedule_type": string,"scheduled_date"?: string | null,"template_name"?: string | null
                  }
                  Update: {
                    "channel"?: string,"created_at"?: string,"created_by"?: string,"filter_json"?: NonNullable<Json>,"id"?: string,"is_enabled"?: boolean,"last_run_ist_date"?: string | null,"message_body"?: string,"name"?: string,"run_time_ist"?: string | null,"schedule_type"?: string,"scheduled_date"?: string | null,"template_name"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "notification_campaigns_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"notification_outbox": {
                  Row: {
                    "attempts": number,"category": string,"created_at": string,"id": string,"idempotency_key": string,"last_error": string | null,"next_retry_at": string,"phone": string,"processing_started_at": string | null,"provider_msg_id": string | null,"status": string,"template_name": string,"template_vars": NonNullable<Json>,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"category": string,"created_at"?: string,"id"?: string,"idempotency_key": string,"last_error"?: string | null,"next_retry_at"?: string,"phone": string,"processing_started_at"?: string | null,"provider_msg_id"?: string | null,"status"?: string,"template_name": string,"template_vars"?: NonNullable<Json>,"user_id": string
                  }
                  Update: {
                    "attempts"?: number,"category"?: string,"created_at"?: string,"id"?: string,"idempotency_key"?: string,"last_error"?: string | null,"next_retry_at"?: string,"phone"?: string,"processing_started_at"?: string | null,"provider_msg_id"?: string | null,"status"?: string,"template_name"?: string,"template_vars"?: NonNullable<Json>,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "notification_outbox_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"order_items": {
                  Row: {
                    "batch_number_snapshot": string,"cgst_amount_paise": number,"exempt_amount_paise": number,"gst_rate_bps_snapshot": number,"hsn_code_snapshot": string,"id": string,"line_total_paise": number,"mrp_paise_snapshot": number,"net_quantity_snapshot": string,"oos_refunded_qty": number,"order_id": string,"product_name_snapshot": string,"quantity": number,"sgst_amount_paise": number,"taxable_amount_paise": number,"unit_price_paise": number,"variant_id": string,"variant_label_snapshot": string
                  }
                  ComputedFields: never
                  Insert: {
                    "batch_number_snapshot": string,"cgst_amount_paise"?: number,"exempt_amount_paise": number,"gst_rate_bps_snapshot": number,"hsn_code_snapshot": string,"id"?: string,"line_total_paise": number,"mrp_paise_snapshot": number,"net_quantity_snapshot": string,"oos_refunded_qty"?: number,"order_id": string,"product_name_snapshot": string,"quantity": number,"sgst_amount_paise"?: number,"taxable_amount_paise"?: number,"unit_price_paise": number,"variant_id": string,"variant_label_snapshot": string
                  }
                  Update: {
                    "batch_number_snapshot"?: string,"cgst_amount_paise"?: number,"exempt_amount_paise"?: number,"gst_rate_bps_snapshot"?: number,"hsn_code_snapshot"?: string,"id"?: string,"line_total_paise"?: number,"mrp_paise_snapshot"?: number,"net_quantity_snapshot"?: string,"oos_refunded_qty"?: number,"order_id"?: string,"product_name_snapshot"?: string,"quantity"?: number,"sgst_amount_paise"?: number,"taxable_amount_paise"?: number,"unit_price_paise"?: number,"variant_id"?: string,"variant_label_snapshot"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "order_items_order_id_fkey"
      columns: ["order_id"]
isOneToOne: false
      referencedRelation: "orders"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "order_items_variant_id_fkey"
      columns: ["variant_id"]
isOneToOne: false
      referencedRelation: "product_variants"
      referencedColumns: ["id"]
    }
                  ]
                },"orders": {
                  Row: {
                    "address_snapshot": NonNullable<Json>,"assigned_partner_id": string | null,"cgst_total_paise": number,"cod_settlement_id": string | null,"created_at": string,"delivered_at": string | null,"delivery_date": string,"delivery_fee_paise": number,"dispute_deducted_paise": number,"dispute_resolved_at": string | null,"exempt_total_paise": number,"expires_at": string | null,"failure_fault": string | null,"failure_reason": string | null,"handover_mode": Database["public"]['Enums']["handover_enum"],"id": string,"idempotency_key": string,"invoice_number": string | null,"locked_amount_paise": number,"order_number": string,"order_type": Database["public"]['Enums']["order_type_enum"],"payment_mode": Database["public"]['Enums']["payment_mode_enum"],"payment_status": Database["public"]['Enums']["payment_status_enum"],"pg_order_id": string | null,"pg_payment_id": string | null,"pod_gps_distance_m": number | null,"pod_purged_at": string | null,"pod_source": string | null,"pod_storage_path": string | null,"pod_uploaded_at": string | null,"route_sequence": number | null,"sgst_total_paise": number,"slot_id": string,"source": Database["public"]['Enums']["order_source_enum"],"status": Database["public"]['Enums']["order_status_enum"],"stock_deducted_at": string | null,"stock_restored_at": string | null,"store_legal_profile_id": number | null,"subtotal_paise": number,"taxable_total_paise": number,"total_amount_paise": number,"updated_at": string,"user_id": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "address_snapshot": NonNullable<Json>,"assigned_partner_id"?: string | null,"cgst_total_paise"?: number,"cod_settlement_id"?: string | null,"created_at"?: string,"delivered_at"?: string | null,"delivery_date": string,"delivery_fee_paise": number,"dispute_deducted_paise"?: number,"dispute_resolved_at"?: string | null,"exempt_total_paise": number,"expires_at"?: string | null,"failure_fault"?: string | null,"failure_reason"?: string | null,"handover_mode": Database["public"]['Enums']["handover_enum"],"id"?: string,"idempotency_key": string,"invoice_number"?: string | null,"locked_amount_paise"?: number,"order_number": string,"order_type": Database["public"]['Enums']["order_type_enum"],"payment_mode": Database["public"]['Enums']["payment_mode_enum"],"payment_status": Database["public"]['Enums']["payment_status_enum"],"pg_order_id"?: string | null,"pg_payment_id"?: string | null,"pod_gps_distance_m"?: number | null,"pod_purged_at"?: string | null,"pod_source"?: string | null,"pod_storage_path"?: string | null,"pod_uploaded_at"?: string | null,"route_sequence"?: number | null,"sgst_total_paise"?: number,"slot_id": string,"source": Database["public"]['Enums']["order_source_enum"],"status": Database["public"]['Enums']["order_status_enum"],"stock_deducted_at"?: string | null,"stock_restored_at"?: string | null,"store_legal_profile_id"?: number | null,"subtotal_paise": number,"taxable_total_paise"?: number,"total_amount_paise": number,"updated_at"?: string,"user_id": string,"version"?: number
                  }
                  Update: {
                    "address_snapshot"?: NonNullable<Json>,"assigned_partner_id"?: string | null,"cgst_total_paise"?: number,"cod_settlement_id"?: string | null,"created_at"?: string,"delivered_at"?: string | null,"delivery_date"?: string,"delivery_fee_paise"?: number,"dispute_deducted_paise"?: number,"dispute_resolved_at"?: string | null,"exempt_total_paise"?: number,"expires_at"?: string | null,"failure_fault"?: string | null,"failure_reason"?: string | null,"handover_mode"?: Database["public"]['Enums']["handover_enum"],"id"?: string,"idempotency_key"?: string,"invoice_number"?: string | null,"locked_amount_paise"?: number,"order_number"?: string,"order_type"?: Database["public"]['Enums']["order_type_enum"],"payment_mode"?: Database["public"]['Enums']["payment_mode_enum"],"payment_status"?: Database["public"]['Enums']["payment_status_enum"],"pg_order_id"?: string | null,"pg_payment_id"?: string | null,"pod_gps_distance_m"?: number | null,"pod_purged_at"?: string | null,"pod_source"?: string | null,"pod_storage_path"?: string | null,"pod_uploaded_at"?: string | null,"route_sequence"?: number | null,"sgst_total_paise"?: number,"slot_id"?: string,"source"?: Database["public"]['Enums']["order_source_enum"],"status"?: Database["public"]['Enums']["order_status_enum"],"stock_deducted_at"?: string | null,"stock_restored_at"?: string | null,"store_legal_profile_id"?: number | null,"subtotal_paise"?: number,"taxable_total_paise"?: number,"total_amount_paise"?: number,"updated_at"?: string,"user_id"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "orders_assigned_partner_id_fkey"
      columns: ["assigned_partner_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "orders_cod_settlement_id_fkey"
      columns: ["cod_settlement_id"]
isOneToOne: false
      referencedRelation: "shift_cod_settlements"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "orders_slot_id_fkey"
      columns: ["slot_id"]
isOneToOne: false
      referencedRelation: "delivery_slots"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "orders_store_legal_profile_id_fkey"
      columns: ["store_legal_profile_id"]
isOneToOne: false
      referencedRelation: "store_legal_profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "orders_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"otp_challenges": {
                  Row: {
                    "attempts": number,"consumed_at": string | null,"created_at": string,"expires_at": string,"id": string,"otp_hash": string,"phone": string,"request_ip": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"consumed_at"?: string | null,"created_at"?: string,"expires_at": string,"id"?: string,"otp_hash": string,"phone": string,"request_ip"?: string | null
                  }
                  Update: {
                    "attempts"?: number,"consumed_at"?: string | null,"created_at"?: string,"expires_at"?: string,"id"?: string,"otp_hash"?: string,"phone"?: string,"request_ip"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"parent_products": {
                  Row: {
                    "batch_number": string,"category": string,"compliance_notes": string | null,"country_of_origin": string,"created_at": string,"description": string,"food_type_symbol": string,"id": string,"image_url": string,"is_archived": boolean,"name": string,"packer_details": string,"shelf_life_text": string,"slug": string,"sort_order": number,"storage_instructions": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "batch_number": string,"category": string,"compliance_notes"?: string | null,"country_of_origin"?: string,"created_at"?: string,"description": string,"food_type_symbol"?: string,"id"?: string,"image_url": string,"is_archived"?: boolean,"name": string,"packer_details": string,"shelf_life_text": string,"slug": string,"sort_order"?: number,"storage_instructions": string,"updated_at"?: string
                  }
                  Update: {
                    "batch_number"?: string,"category"?: string,"compliance_notes"?: string | null,"country_of_origin"?: string,"created_at"?: string,"description"?: string,"food_type_symbol"?: string,"id"?: string,"image_url"?: string,"is_archived"?: boolean,"name"?: string,"packer_details"?: string,"shelf_life_text"?: string,"slug"?: string,"sort_order"?: number,"storage_instructions"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"phone_restriction_hashes": {
                  Row: {
                    "cod_blocked": boolean,"created_at": string,"phone_hash": string
                  }
                  ComputedFields: never
                  Insert: {
                    "cod_blocked"?: boolean,"created_at"?: string,"phone_hash": string
                  }
                  Update: {
                    "cod_blocked"?: boolean,"created_at"?: string,"phone_hash"?: string
                  }
                  Relationships: [
                    
                  ]
                },"pin_gate_challenges": {
                  Row: {
                    "consumed_at": string | null,"created_at": string,"expires_at": string,"id": string,"nonce_hash": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "consumed_at"?: string | null,"created_at"?: string,"expires_at": string,"id"?: string,"nonce_hash": string,"user_id": string
                  }
                  Update: {
                    "consumed_at"?: string | null,"created_at"?: string,"expires_at"?: string,"id"?: string,"nonce_hash"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "pin_gate_challenges_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"product_variants": {
                  Row: {
                    "allow_one_time": boolean,"allow_subscription": boolean,"created_at": string,"gst_rate_bps": number,"hsn_code": string,"id": string,"is_archived": boolean,"label": string,"mrp_paise": number,"net_quantity": string,"one_time_in_stock": boolean,"one_time_price_paise": number,"one_time_stock_count": number | null,"parent_product_id": string,"subscription_in_stock": boolean,"subscription_price_paise": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "allow_one_time"?: boolean,"allow_subscription"?: boolean,"created_at"?: string,"gst_rate_bps"?: number,"hsn_code"?: string,"id"?: string,"is_archived"?: boolean,"label": string,"mrp_paise": number,"net_quantity": string,"one_time_in_stock"?: boolean,"one_time_price_paise": number,"one_time_stock_count"?: number | null,"parent_product_id": string,"subscription_in_stock"?: boolean,"subscription_price_paise": number,"updated_at"?: string
                  }
                  Update: {
                    "allow_one_time"?: boolean,"allow_subscription"?: boolean,"created_at"?: string,"gst_rate_bps"?: number,"hsn_code"?: string,"id"?: string,"is_archived"?: boolean,"label"?: string,"mrp_paise"?: number,"net_quantity"?: string,"one_time_in_stock"?: boolean,"one_time_price_paise"?: number,"one_time_stock_count"?: number | null,"parent_product_id"?: string,"subscription_in_stock"?: boolean,"subscription_price_paise"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "product_variants_parent_product_id_fkey"
      columns: ["parent_product_id"]
isOneToOne: false
      referencedRelation: "parent_products"
      referencedColumns: ["id"]
    }
                  ]
                },"security_audit_logs": {
                  Row: {
                    "action": string,"actor_role": string | null,"actor_user_id": string | null,"created_at": string,"id": number,"ip_address": string | null,"metadata_json": NonNullable<Json>,"target_id": string | null,"target_type": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_role"?: string | null,"actor_user_id"?: string | null,"created_at"?: string,"id"?: number,"ip_address"?: string | null,"metadata_json"?: NonNullable<Json>,"target_id"?: string | null,"target_type": string
                  }
                  Update: {
                    "action"?: string,"actor_role"?: string | null,"actor_user_id"?: string | null,"created_at"?: string,"id"?: number,"ip_address"?: string | null,"metadata_json"?: NonNullable<Json>,"target_id"?: string | null,"target_type"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "security_audit_logs_actor_user_id_fkey"
      columns: ["actor_user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"service_zones": {
                  Row: {
                    "created_at": string,"hub_lat": number,"hub_lng": number,"id": string,"is_active": boolean,"name": string,"polygon_geojson": NonNullable<Json>,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"hub_lat": number,"hub_lng": number,"id"?: string,"is_active"?: boolean,"name": string,"polygon_geojson": NonNullable<Json>,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"hub_lat"?: number,"hub_lng"?: number,"id"?: string,"is_active"?: boolean,"name"?: string,"polygon_geojson"?: NonNullable<Json>,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"shift_cod_settlements": {
                  Row: {
                    "calculated_cod_paise": number,"collected_cod_paise": number,"id": string,"partner_id": string,"settled_at": string,"settled_by": string,"shift_date": string,"shortfall_note": string | null,"slot_id": string,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "calculated_cod_paise": number,"collected_cod_paise": number,"id"?: string,"partner_id": string,"settled_at"?: string,"settled_by": string,"shift_date": string,"shortfall_note"?: string | null,"slot_id": string,"status": string
                  }
                  Update: {
                    "calculated_cod_paise"?: number,"collected_cod_paise"?: number,"id"?: string,"partner_id"?: string,"settled_at"?: string,"settled_by"?: string,"shift_date"?: string,"shortfall_note"?: string | null,"slot_id"?: string,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "shift_cod_settlements_partner_id_fkey"
      columns: ["partner_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "shift_cod_settlements_settled_by_fkey"
      columns: ["settled_by"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "shift_cod_settlements_slot_id_fkey"
      columns: ["slot_id"]
isOneToOne: false
      referencedRelation: "delivery_slots"
      referencedColumns: ["id"]
    }
                  ]
                },"store_legal_profiles": {
                  Row: {
                    "address_text": string,"created_by": string | null,"effective_from": string,"fssai_number": string,"gstin": string,"id": number,"legal_name": string,"state_code": string,"trade_name": string
                  }
                  ComputedFields: never
                  Insert: {
                    "address_text": string,"created_by"?: string | null,"effective_from"?: string,"fssai_number": string,"gstin": string,"id"?: number,"legal_name": string,"state_code"?: string,"trade_name": string
                  }
                  Update: {
                    "address_text"?: string,"created_by"?: string | null,"effective_from"?: string,"fssai_number"?: string,"gstin"?: string,"id"?: number,"legal_name"?: string,"state_code"?: string,"trade_name"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "store_legal_profiles_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"subscription_ledger_overrides": {
                  Row: {
                    "created_at": string,"delivery_date": string,"handover_mode": Database["public"]['Enums']["handover_enum"],"id": string,"is_materialized": boolean,"override_type": Database["public"]['Enums']["override_enum"],"pricing_tier": Database["public"]['Enums']["pricing_tier_enum"],"quantity": number,"subscription_id": string | null,"updated_at": string,"user_id": string,"variant_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"delivery_date": string,"handover_mode"?: Database["public"]['Enums']["handover_enum"],"id"?: string,"is_materialized"?: boolean,"override_type": Database["public"]['Enums']["override_enum"],"pricing_tier"?: Database["public"]['Enums']["pricing_tier_enum"],"quantity": number,"subscription_id"?: string | null,"updated_at"?: string,"user_id": string,"variant_id": string
                  }
                  Update: {
                    "created_at"?: string,"delivery_date"?: string,"handover_mode"?: Database["public"]['Enums']["handover_enum"],"id"?: string,"is_materialized"?: boolean,"override_type"?: Database["public"]['Enums']["override_enum"],"pricing_tier"?: Database["public"]['Enums']["pricing_tier_enum"],"quantity"?: number,"subscription_id"?: string | null,"updated_at"?: string,"user_id"?: string,"variant_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "subscription_ledger_overrides_subscription_id_fkey"
      columns: ["subscription_id"]
isOneToOne: false
      referencedRelation: "subscriptions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "subscription_ledger_overrides_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "subscription_ledger_overrides_variant_id_fkey"
      columns: ["variant_id"]
isOneToOne: false
      referencedRelation: "product_variants"
      referencedColumns: ["id"]
    }
                  ]
                },"subscriptions": {
                  Row: {
                    "consecutive_skips": number,"created_at": string,"frequency": Database["public"]['Enums']["sub_freq_enum"],"handover_mode": Database["public"]['Enums']["handover_enum"],"id": string,"last_skip_date": string | null,"parent_product_id": string,"quantity": number,"start_date": string,"status": Database["public"]['Enums']["sub_status_enum"],"updated_at": string,"user_id": string,"variant_id": string,"weekdays_mask": (number)[] | null
                  }
                  ComputedFields: never
                  Insert: {
                    "consecutive_skips"?: number,"created_at"?: string,"frequency": Database["public"]['Enums']["sub_freq_enum"],"handover_mode"?: Database["public"]['Enums']["handover_enum"],"id"?: string,"last_skip_date"?: string | null,"parent_product_id": string,"quantity": number,"start_date": string,"status"?: Database["public"]['Enums']["sub_status_enum"],"updated_at"?: string,"user_id": string,"variant_id": string,"weekdays_mask"?: (number)[] | null
                  }
                  Update: {
                    "consecutive_skips"?: number,"created_at"?: string,"frequency"?: Database["public"]['Enums']["sub_freq_enum"],"handover_mode"?: Database["public"]['Enums']["handover_enum"],"id"?: string,"last_skip_date"?: string | null,"parent_product_id"?: string,"quantity"?: number,"start_date"?: string,"status"?: Database["public"]['Enums']["sub_status_enum"],"updated_at"?: string,"user_id"?: string,"variant_id"?: string,"weekdays_mask"?: (number)[] | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "fk_subscriptions_variant_parent"
      columns: ["variant_id","parent_product_id"]
isOneToOne: false
      referencedRelation: "product_variants"
      referencedColumns: ["id","parent_product_id"]
    },{
      foreignKeyName: "subscriptions_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"user_notifications": {
                  Row: {
                    "body": string,"created_at": string,"id": string,"is_read": boolean,"link_url": string | null,"title": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "body": string,"created_at"?: string,"id"?: string,"is_read"?: boolean,"link_url"?: string | null,"title": string,"user_id": string
                  }
                  Update: {
                    "body"?: string,"created_at"?: string,"id"?: string,"is_read"?: boolean,"link_url"?: string | null,"title"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "user_notifications_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"user_sessions": {
                  Row: {
                    "created_at": string,"expires_at": string,"id": string,"last_seen_at": string,"revoked_at": string | null,"token_hash": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"expires_at": string,"id"?: string,"last_seen_at"?: string,"revoked_at"?: string | null,"token_hash": string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"expires_at"?: string,"id"?: string,"last_seen_at"?: string,"revoked_at"?: string | null,"token_hash"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "user_sessions_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"users": {
                  Row: {
                    "anonymized_at": string | null,"cod_blocked": boolean,"created_at": string,"deletion_requested_at": string | null,"full_name": string,"id": string,"is_active": boolean,"last_active_at": string,"marketing_whatsapp_opt_in": boolean,"phone": string,"pin_encrypted": string | null,"pin_failed_attempts": number,"pin_locked_until": string | null,"policy_version_accepted": string | null,"role": Database["public"]['Enums']["user_role_enum"],"subscription_address_id": string | null,"terms_accepted_at": string | null,"updated_at": string,"whatsapp_bsuid": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "anonymized_at"?: string | null,"cod_blocked"?: boolean,"created_at"?: string,"deletion_requested_at"?: string | null,"full_name"?: string,"id"?: string,"is_active"?: boolean,"last_active_at"?: string,"marketing_whatsapp_opt_in"?: boolean,"phone": string,"pin_encrypted"?: string | null,"pin_failed_attempts"?: number,"pin_locked_until"?: string | null,"policy_version_accepted"?: string | null,"role"?: Database["public"]['Enums']["user_role_enum"],"subscription_address_id"?: string | null,"terms_accepted_at"?: string | null,"updated_at"?: string,"whatsapp_bsuid"?: string | null
                  }
                  Update: {
                    "anonymized_at"?: string | null,"cod_blocked"?: boolean,"created_at"?: string,"deletion_requested_at"?: string | null,"full_name"?: string,"id"?: string,"is_active"?: boolean,"last_active_at"?: string,"marketing_whatsapp_opt_in"?: boolean,"phone"?: string,"pin_encrypted"?: string | null,"pin_failed_attempts"?: number,"pin_locked_until"?: string | null,"policy_version_accepted"?: string | null,"role"?: Database["public"]['Enums']["user_role_enum"],"subscription_address_id"?: string | null,"terms_accepted_at"?: string | null,"updated_at"?: string,"whatsapp_bsuid"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "fk_users_subscription_address"
      columns: ["id","subscription_address_id"]
isOneToOne: false
      referencedRelation: "addresses"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"wallet_topups": {
                  Row: {
                    "amount_paise": number,"created_at": string,"expires_at": string,"id": string,"idempotency_key": string,"pg_order_id": string | null,"pg_payment_id": string | null,"status": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_paise": number,"created_at"?: string,"expires_at": string,"id"?: string,"idempotency_key": string,"pg_order_id"?: string | null,"pg_payment_id"?: string | null,"status"?: string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "amount_paise"?: number,"created_at"?: string,"expires_at"?: string,"id"?: string,"idempotency_key"?: string,"pg_order_id"?: string | null,"pg_payment_id"?: string | null,"status"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "wallet_topups_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"wallet_transactions": {
                  Row: {
                    "actor_user_id": string | null,"amount_paise": number,"available_after_paise": number,"created_at": string,"external_ref": string | null,"id": string,"idempotency_key": string,"locked_after_paise": number,"order_id": string | null,"reason": string,"txn_type": Database["public"]['Enums']["wallet_txn_enum"],"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_user_id"?: string | null,"amount_paise": number,"available_after_paise": number,"created_at"?: string,"external_ref"?: string | null,"id"?: string,"idempotency_key": string,"locked_after_paise": number,"order_id"?: string | null,"reason": string,"txn_type": Database["public"]['Enums']["wallet_txn_enum"],"user_id": string
                  }
                  Update: {
                    "actor_user_id"?: string | null,"amount_paise"?: number,"available_after_paise"?: number,"created_at"?: string,"external_ref"?: string | null,"id"?: string,"idempotency_key"?: string,"locked_after_paise"?: number,"order_id"?: string | null,"reason"?: string,"txn_type"?: Database["public"]['Enums']["wallet_txn_enum"],"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "wallet_transactions_actor_user_id_fkey"
      columns: ["actor_user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "wallet_transactions_order_id_fkey"
      columns: ["order_id"]
isOneToOne: false
      referencedRelation: "orders"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "wallet_transactions_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"wallets": {
                  Row: {
                    "available_balance_paise": number,"locked_balance_paise": number,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "available_balance_paise"?: number,"locked_balance_paise"?: number,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "available_balance_paise"?: number,"locked_balance_paise"?: number,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "wallets_user_id_fkey"
      columns: ["user_id"]
isOneToOne: true
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"whatsapp_sessions": {
                  Row: {
                    "expires_at": string,"id": string,"phone": string | null,"state_json": NonNullable<Json>,"step": string,"updated_at": string,"user_id": string | null,"whatsapp_bsuid": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "expires_at": string,"id"?: string,"phone"?: string | null,"state_json"?: NonNullable<Json>,"step": string,"updated_at"?: string,"user_id"?: string | null,"whatsapp_bsuid"?: string | null
                  }
                  Update: {
                    "expires_at"?: string,"id"?: string,"phone"?: string | null,"state_json"?: NonNullable<Json>,"step"?: string,"updated_at"?: string,"user_id"?: string | null,"whatsapp_bsuid"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "whatsapp_sessions_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"whatsapp_webhook_events": {
                  Row: {
                    "received_at": string,"wamid": string
                  }
                  ComputedFields: never
                  Insert: {
                    "received_at"?: string,"wamid": string
                  }
                  Update: {
                    "received_at"?: string,"wamid"?: string
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "rpc_admin_adjust_wallet":
{ Args: { "p_actor_user_id": string,"p_amount_paise": number,"p_direction": string,"p_external_ref"?: string,"p_idempotency_key": string,"p_ip_address"?: string,"p_reason": string,"p_target_user_id": string }; Returns: Json
                           },
"rpc_admin_cancel_order":
{ Args: { "p_actor_user_id": string,"p_expected_version"?: number,"p_idempotency_key"?: string,"p_ip_address"?: string,"p_order_id": string,"p_reason": string,"p_restore_stock"?: boolean }; Returns: Json
                           },
"rpc_admin_create_manual_order":
{ Args: { "p_actor_user_id": string,"p_address_snapshot": Json,"p_customer_name": string,"p_customer_phone": string,"p_delivery_date": string,"p_distance_km": number,"p_handover_mode": Database["public"]['Enums']["handover_enum"],"p_idempotency_key": string,"p_ip_address"?: string,"p_items": Json,"p_payment_mode": Database["public"]['Enums']["payment_mode_enum"],"p_slot_id": string,"p_waive_delivery_fee"?: boolean }; Returns: Json
                           },
"rpc_admin_filing_summary":
{ Args: { "p_from_date": string,"p_mode"?: string,"p_to_date": string }; Returns: Json
                           },
"rpc_admin_mark_order_oos":
{ Args: { "p_actor_user_id": string,"p_expected_version"?: number,"p_idempotency_key": string,"p_ip_address"?: string,"p_oos_items": Json,"p_order_id": string,"p_reason": string }; Returns: Json
                           },
"rpc_admin_packing_summary":
{ Args: { "p_delivery_date": string,"p_slot_id": string }; Returns: Json
                           },
"rpc_admin_update_staff":
{ Args: { "p_actor_user_id": string,"p_full_name"?: string,"p_ip_address"?: string,"p_is_active"?: boolean,"p_pin_encrypted"?: string,"p_role"?: Database["public"]['Enums']["user_role_enum"],"p_target_user_id": string }; Returns: Json
                           },
"rpc_approve_account_deletion":
{ Args: { "p_actor_user_id": string,"p_ip_address"?: string,"p_phone_restriction_hash"?: string,"p_target_user_id": string }; Returns: Json
                           },
"rpc_archive_variant_with_migration":
{ Args: { "p_actor_user_id": string,"p_ip_address"?: string,"p_migrate_to_variant_id"?: string,"p_variant_id": string }; Returns: Json
                           },
"rpc_assign_or_reassign_orders":
{ Args: { "p_actor_user_id": string,"p_assignments": Json,"p_force_reassign"?: boolean,"p_ip_address"?: string,"p_partner_id": string }; Returns: Json
                           },
"rpc_bulk_update_address_serviceability":
{ Args: { "p_updates": Json }; Returns: Json
                           },
"rpc_calculate_order_quote":
{ Args: { "p_delivery_fee_override_paise"?: number,"p_distance_km": number,"p_fee_scope"?: Database["public"]['Enums']["fee_scope_enum"],"p_items": Json,"p_slot_id": string }; Returns: Json
                           },
"rpc_checkout_one_time":
{ Args: { "p_address_id": string,"p_delivery_date": string,"p_expected_total_paise": number,"p_handover_mode": Database["public"]['Enums']["handover_enum"],"p_idempotency_key": string,"p_items": Json,"p_payment_mode": Database["public"]['Enums']["payment_mode_enum"],"p_slot_id": string,"p_source": Database["public"]['Enums']["order_source_enum"],"p_user_id": string,"p_whatsapp_address_snapshot"?: Json,"p_whatsapp_distance_km"?: number,"p_whatsapp_is_serviceable"?: boolean }; Returns: Json
                           },
"rpc_claim_outbox_batch":
{ Args: { "p_limit"?: number,"p_stale_minutes"?: number }; Returns: Json
                           },
"rpc_claim_pin_attempt":
{ Args: { "p_nonce_hash": string }; Returns: Json
                           },
"rpc_complete_order_delivery":
{ Args: { "p_order_id": string,"p_partner_id": string }; Returns: Json
                           },
"rpc_complete_pin_login":
{ Args: { "p_ip_address"?: string,"p_nonce_hash": string,"p_session_token_hash": string }; Returns: Json
                           },
"rpc_confirm_pg_order":
{ Args: { "p_amount_paise": number,"p_currency": string,"p_event_status"?: string,"p_pg_order_id": string,"p_pg_payment_id": string,"p_purpose": string,"p_ref_id": string }; Returns: Json
                           },
"rpc_create_subscription":
{ Args: { "p_address_id": string,"p_frequency": Database["public"]['Enums']["sub_freq_enum"],"p_handover_mode": Database["public"]['Enums']["handover_enum"],"p_quantity": number,"p_start_date": string,"p_user_id": string,"p_variant_id": string,"p_weekdays_mask"?: (number)[] }; Returns: Json
                           },
"rpc_db_hygiene_cleanup":
{ Args: { "p_batch_limit"?: number }; Returns: Json
                           },
"rpc_expire_pending_pg_orders":
{ Args: { "p_batch_limit"?: number }; Returns: Json
                           },
"rpc_fail_order_delivery":
{ Args: { "p_failure_fault": string,"p_failure_reason"?: string,"p_ip_address"?: string,"p_order_id": string,"p_partner_id": string }; Returns: Json
                           },
"rpc_fanout_campaign":
{ Args: { "p_actor_user_id"?: string,"p_campaign_id": string }; Returns: Json
                           },
"rpc_initiate_wallet_topup":
{ Args: { "p_amount_paise": number,"p_expiry_minutes"?: number,"p_idempotency_key": string,"p_user_id": string }; Returns: Json
                           },
"rpc_pause_or_cancel_subscription":
{ Args: { "p_action": string,"p_effective_resume_date"?: string,"p_orphan_addon_action"?: string,"p_subscription_id": string,"p_user_id": string }; Returns: Json
                           },
"rpc_resolve_dispute":
{ Args: { "p_actor_user_id": string,"p_deduction_paise": number,"p_idempotency_key"?: string,"p_ip_address"?: string,"p_note": string,"p_order_id": string }; Returns: Json
                           },
"rpc_run_morning_cutoff_batch":
{ Args: { "p_batch_size"?: number,"p_cursor_user_id"?: string,"p_target_delivery_date": string }; Returns: Json
                           },
"rpc_settle_shift_cod":
{ Args: { "p_actor_user_id": string,"p_collected_cod_paise": number,"p_ip_address"?: string,"p_partner_id": string,"p_shift_date": string,"p_shortfall_note"?: string,"p_slot_id": string }; Returns: Json
                           },
"rpc_update_subscription_address":
{ Args: { "p_address_id": string,"p_user_id": string }; Returns: Json
                           },
"rpc_upsert_ledger_override":
{ Args: { "p_delivery_date": string,"p_handover_mode"?: Database["public"]['Enums']["handover_enum"],"p_override_type": Database["public"]['Enums']["override_enum"],"p_quantity"?: number,"p_subscription_id"?: string,"p_user_id": string,"p_variant_id"?: string }; Returns: Json
                           },
"rpc_verify_otp_challenge":
{ Args: { "p_challenge_id": string,"p_ip_address"?: string,"p_otp_hash": string,"p_phone": string,"p_phone_restriction_hash": string,"p_pin_gate_nonce_hash"?: string,"p_session_token_hash"?: string }; Returns: Json
                           }
          }
          Enums: {
            "express_mod_enum": "NONE"|"SURCHARGE"|"MIN_FLOOR","fee_mode_enum": "SLABS"|"BASE_PLUS_KM","fee_scope_enum": "SUBSCRIPTION"|"ONE_TIME","handover_enum": "DOORSTEP_DROP"|"HAND_TO_HAND","order_source_enum": "WEB"|"WHATSAPP"|"SUBSCRIPTION_CRON"|"ADMIN_MANUAL","order_status_enum": "PENDING_PAYMENT"|"CONFIRMED"|"ASSIGNED"|"OUT_FOR_DELIVERY"|"DELIVERED"|"DISPUTED_HOLD"|"CANCELLED"|"FAILED_UNDELIVERED"|"EXPIRED","order_type_enum": "MORNING_SUBSCRIPTION"|"ONE_TIME","override_enum": "SKIP"|"QTY_CHANGE"|"ONE_TIME_ADDON","payment_mode_enum": "WALLET"|"ONLINE_PG"|"COD"|"PAID_OFFLINE","payment_status_enum": "PENDING_PAYMENT"|"PENDING_COD"|"LOCKED"|"PAID"|"PAID_COD"|"DISPUTED_HOLD"|"REFUNDED"|"PARTIALLY_REFUNDED"|"FAILED","pricing_tier_enum": "SUBSCRIPTION"|"ONE_TIME","slot_type_enum": "MORNING_SUB"|"ONE_TIME","sub_freq_enum": "DAILY"|"ALTERNATE_DAYS"|"CUSTOM_WEEKDAYS","sub_status_enum": "ACTIVE"|"PAUSED"|"CANCELLED","user_role_enum": "CUSTOMER"|"OPERATIONS_STAFF"|"SUPER_ADMIN"|"DELIVERY_PARTNER","wallet_txn_enum": "TOPUP"|"LOCK"|"RELEASE"|"SETTLE_DEBIT"|"REFUND_CREDIT"|"DISPUTE_DEDUCT"|"ADMIN_CREDIT"|"ADMIN_DEBIT"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            "express_mod_enum": ["NONE", "SURCHARGE", "MIN_FLOOR"],"fee_mode_enum": ["SLABS", "BASE_PLUS_KM"],"fee_scope_enum": ["SUBSCRIPTION", "ONE_TIME"],"handover_enum": ["DOORSTEP_DROP", "HAND_TO_HAND"],"order_source_enum": ["WEB", "WHATSAPP", "SUBSCRIPTION_CRON", "ADMIN_MANUAL"],"order_status_enum": ["PENDING_PAYMENT", "CONFIRMED", "ASSIGNED", "OUT_FOR_DELIVERY", "DELIVERED", "DISPUTED_HOLD", "CANCELLED", "FAILED_UNDELIVERED", "EXPIRED"],"order_type_enum": ["MORNING_SUBSCRIPTION", "ONE_TIME"],"override_enum": ["SKIP", "QTY_CHANGE", "ONE_TIME_ADDON"],"payment_mode_enum": ["WALLET", "ONLINE_PG", "COD", "PAID_OFFLINE"],"payment_status_enum": ["PENDING_PAYMENT", "PENDING_COD", "LOCKED", "PAID", "PAID_COD", "DISPUTED_HOLD", "REFUNDED", "PARTIALLY_REFUNDED", "FAILED"],"pricing_tier_enum": ["SUBSCRIPTION", "ONE_TIME"],"slot_type_enum": ["MORNING_SUB", "ONE_TIME"],"sub_freq_enum": ["DAILY", "ALTERNATE_DAYS", "CUSTOM_WEEKDAYS"],"sub_status_enum": ["ACTIVE", "PAUSED", "CANCELLED"],"user_role_enum": ["CUSTOMER", "OPERATIONS_STAFF", "SUPER_ADMIN", "DELIVERY_PARTNER"],"wallet_txn_enum": ["TOPUP", "LOCK", "RELEASE", "SETTLE_DEBIT", "REFUND_CREDIT", "DISPUTE_DEDUCT", "ADMIN_CREDIT", "ADMIN_DEBIT"]
          }
        }
} as const
