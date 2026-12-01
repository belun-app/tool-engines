/**
 * Adds UTM campaign parameters to a URL without breaking ad-platform placeholders, predicts the
 * GA4 default channel group of the result, checks finished links and tags lists of links.
 */

export {
  type MacroStyle,
  UTM_FIELDS,
  type UtmCampaignUrlInput,
  type UtmCampaignUrlResult,
  type UtmField,
  type UtmOptions,
  buildUtmUrl,
  cleanUtmValue,
  collectParams,
  encodeUtmValue,
  findMacros,
  isTemplateBase,
  macroStyle,
  utmQuery,
} from "./_utm-core.js";
export {
  GA4_PAID_REGEX,
  GA4_RULES,
  GA4_SHOP_CAMPAIGN_REGEX,
  type Ga4MediumVerdict,
  type Ga4Reason,
  type Ga4Rule,
  GA4_SOURCE_COUNT,
  ga4Channel,
  ga4ChannelForMedium,
  isSiteName,
  listedSource,
  sourceCategory,
} from "./_utm-channels.js";
export {
  type MacroProblem,
  UTM_PRESETS,
  type UtmPreset,
  macroProblem,
  utmPreset,
  utmPresetsFor,
} from "./_utm-platforms.js";
export {
  GA4_PAGE_LOCATION_MAX,
  UTM_LINK_CODES,
  UTM_VALUE_CODES,
  type UtmIssue,
  type UtmIssueCode,
  type UtmIssueLevel,
  type UtmLinkCheck,
  checkTaggedLink,
  lintUtmValues,
  utmKeyFor,
} from "./_utm-lint.js";
export {
  BULK_MAX_ROWS,
  type BulkOptions,
  type BulkResult,
  type BulkRow,
  type SpellingGroup,
  buildBulk,
  bulkCsv,
  campaignKit,
  csvCell,
  decodeForm,
  encodeForm,
  parseDelimited,
} from "./_utm-bulk.js";
