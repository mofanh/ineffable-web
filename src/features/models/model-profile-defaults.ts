import type { AdminModelProfilePayload } from "@/lib/api/api-client"

export const emptyModel: AdminModelProfilePayload = {
  display_name: "",
  endpoint_kind: "openai_compatible",
  upstream_model_name: "",
  upstream_base_url: "",
  upstream_api_key_ref: null,
  default_temperature: null,
  default_top_p: null,
  default_frequency_penalty: null,
  default_presence_penalty: null,
  context_window_tokens: null,
  max_output_tokens: null,
  supports_tool_calls: true,
  supports_reasoning: false,
  supports_json_schema: false,
  supports_vision: false,
  usage_multiplier: 1,
  enabled: true,
  sort_order: 0,
  metadata_json: {},
}
