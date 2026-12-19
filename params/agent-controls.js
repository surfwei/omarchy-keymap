import { ui } from "./locale.js";
import { usageFields } from "./usage.js";

/** @typedef {import("./index.js").Field} Field */

/** Account operations recognize the provider by name, so an omitted provider
 * must not consume the first argument meant for the default account.
 * @param {string} route @param {string} usage @returns {Field[] | undefined} */
function accountFields(route, usage) {
  /** --events is an agent-panel protocol. In that mode the host reads a raw
   * credential from stdin instead of prompting with a masked terminal input. */
  const add = route === "omarchy agent account add";
  /** Omit only the panel switch, not the surrounding human-facing options. */
  const fields = usageFields(add ? usage.replace("[--events] ", "") : usage);
  /** Distinguish the provider choice from repeatable lists in account copy. */
  const provider = fields.find(field => field.choices?.includes("claude") && field.choices.includes("codex"));
  if (!provider || provider.repeat) return fields;
  provider.positional = false;
  /** Without a named provider, the default agent may still own multiple accounts. */
  const multi = () => !provider.value || /^(claude|codex|grok)$/.test(provider.value);
  if (add && fields.at(-1).label === "[label]") {
    /** --check exits before starting a login or consuming account parameters. */
    const check = fields.find(field => field.flag === "--check");
    /** Reauthentication targets an existing account rather than adding a label. */
    const reauth = fields.find(field => field.flag === "--reauth");
    provider.active = () => !check?.value;
    if (reauth) {
      reauth.active = () => !check?.value && multi();
      reauth.validate = value => value.startsWith("--") ? `${ui.invalidValue}: --reauth` : undefined;
    }
    fields.at(-1).active = () => !check?.value && !reauth?.value && multi();
    fields.at(-1).validate = value => !provider.value && value.startsWith("--") ? `${ui.invalidValue}: [label]` : undefined;
  }
  if (route === "omarchy agent account remove" && fields.at(-1).label === "[account]") {
    /** --agent disambiguates a provider from an account with the same name. */
    const explicit = fields.find(field => field.flag === "--agent");
    provider.requireWhen = () => Boolean(explicit?.value);
    /** Single-account providers are removed by name alone. */
    const account = fields.at(-1);
    account.active = account.requireWhen = multi;
    account.validate = value => !provider.value && value.startsWith("--") ? `${ui.invalidValue}: [account]` : undefined;
  }
  return fields;
}

/** @param {string} route @param {string} usage @returns {Field[] | undefined} */
export function agentFields(route, usage) {
  if (route.startsWith("omarchy agent account ")) return accountFields(route, usage);
  if (route === "omarchy default agent" && usage.startsWith("[local|") && /^\[[\w|-]+\]$/.test(usage)) {
    /** The host's local example includes a second, optional recipe. */
    const [agent] = usageFields(usage);
    agent.branches = { local: usageFields("[recipe]") };
    return [agent];
  }
  if (route === "omarchy agent crash" && usage === "<pid> [comm] [exe] [signal]") {
    /** The host substitutes defaults for empty comm/exe slots. */
    const fields = usageFields(usage);
    fields[0].integer = { min: 0 };
    fields[1].pad = fields[2].pad = true;
    fields[2].path = true;
    return fields;
  }
  if (route === "omarchy agent usage update" && usage === "[--force] [--limits-only] [--except <agent>] [agent...]") {
    /** Multiple exclusions are accepted as separate --except pairs. */
    const fields = usageFields(usage);
    fields[2].repeat = true;
    return fields;
  }
  if (!route.startsWith("omarchy agent look ")) return;
  /** The application preview's -- is mandatory and belongs to the command.
   * Don't let it be toggled off or swallowed as part of --out. */
  const app = route === "omarchy agent look app" && usage.endsWith(" -- <command> [args...]");
  /** Other look commands have their own positionals before these flags. */
  const fields = usageFields(app ? usage.replace(" -- <command>", " <command>") : usage);
  /** 仅在参数声明匹配时添加专用限制。 */
  for (const field of fields) {
    if (app && field.label === "<command>") field.encode = value => ["--", value];
    if (field.label === "[--after seconds]" || field.label === "[--after ms]") {
      field.integer = field.label === "[--after ms]" ? { min: 0, max: 60000 } : { min: 0 };
      field.validate = value => /^0\d/.test(value) ? `${ui.invalidValue}: ${field.label}` : undefined;
    }
    if (field.label === "[--size WxH]") {
      field.validate = value => value && !/^\d+x\d+$/.test(value) ? `${ui.invalidValue}: --size WxH` : undefined;
    }
    if (field.label === "[--language <code>]") {
      field.validate = value => value && !/^[a-z]{2,3}(-[A-Za-z0-9]+)?$/.test(value) ? `${ui.invalidValue}: --language <code>` : undefined;
    }
    if (field.label === "<file.html|url>" || field.label === "[--theme <name|dir>]") field.path = true;
  }
  return fields;
}
