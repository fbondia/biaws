import { textValue } from "../helpers/text.js";
import { z } from "zod";
import { DOCUMENT_TYPES } from "../../../shared/documentTypes.js";
import { PUBLICATION_STATUSES } from "../../../shared/index.js";

export const documentConversionBodySchema = z
  .object({
    targetType: z.enum(DOCUMENT_TYPES as [string, ...string[]]),
    additionalData: z.enum(["discard", "append"]),
    mode: z.enum(["convert", "catalog-item"]).optional(),
    targetCatalogId: z.string().min(1).optional(),
    applicationId: z.string().nullable().optional(),
    affectedComponentIds: z.array(z.string().min(1)).max(100).optional(),
    expectedUpdatedAt: z.iso.datetime().optional(),
  })
  .strict();

// These schemas describe the HTTP boundary. Database relations, authorization,
// dynamic option lists and uniqueness remain in the domain repositories.
export const routeQuerySchema = z.record(z.string(), z.unknown());
export const optionalObjectBodySchema = z.looseObject({}).optional();
export const publicObjectSchema = z.record(z.string(), z.json());

const legacyRequiredIssueText = (field: "title" | "text") =>
  z
    .unknown()
    .transform((value, context) => {
      try {
        return textValue(value || "").trim();
      } catch {
        context.addIssue({ code: "custom", message: `Invalid issue payload: ${field} must be text` });
        return z.NEVER;
      }
    })
    .refine(Boolean, `Invalid issue payload: ${field} is required`);

export const issueCreateBodySchema = z.looseObject({
  title: legacyRequiredIssueText("title"),
  text: legacyRequiredIssueText("text"),
  type: z.unknown().optional(),
  status: z.unknown().optional(),
  date: z.unknown().optional(),
  comment: z.unknown().optional(),
  applicationId: z.unknown().optional(),
  affectedComponentIds: z.unknown().optional(),
});

export const taxonomyTransferBodySchema = z
  .object({
    sourceTaxonomyId: z.string().trim().min(1),
    destinationTaxonomyId: z.string().trim().min(1),
  })
  .strict();

export type IssueCreateInput = z.input<typeof issueCreateBodySchema>;
export type IssueCreateOutput = z.output<typeof issueCreateBodySchema>;

export const issueResponseSchema = z.looseObject({
  issue: z.looseObject({
    _id: z.string(),
    id: z.string(),
    workspaceId: z.string(),
  }),
});

export const demandResponseSchema = z.looseObject({
  request: z.looseObject({
    id: z.string(),
    workspaceId: z.string(),
  }),
});

export const monitoringTemplateResponseSchema = z.looseObject({
  template: z.looseObject({ id: z.string(), name: z.string(), version: z.string() }),
});

export const publicSecretSchema = z
  .object({
    id: z.string(),
    workspaceId: z.string(),
    applicationId: z.string().nullable(),
    collectionId: z.string(),
    identifier: z.string(),
    name: z.string(),
    description: z.string(),
    type: z.string(),
    environment: z.string(),
    provider: z.string().nullable(),
    status: z.string(),
    provisioningStatus: z.string(),
    currentVersion: z.number(),
    versionCount: z.number(),
    contentKind: z.string(),
    file: z.object({ name: z.string(), mediaType: z.string(), size: z.number() }).nullable(),
    createdAt: z.union([z.string(), z.date()]).optional(),
    createdBy: z.string().nullable().optional(),
    updatedAt: z.union([z.string(), z.date()]).optional(),
    updatedBy: z.string().nullable().optional(),
  })
  .strict();

export const secretResponseSchema = z.object({ secret: publicSecretSchema }).strict();

export type PublicSecret = z.output<typeof publicSecretSchema>;

export const domainBodySchemas = {
  oauthRouter: optionalObjectBodySchema,
  accessRouter: optionalObjectBodySchema,
  auditRouter: z.unknown(),
  catalogRouter: optionalObjectBodySchema,
  catalogTopologyRouter: optionalObjectBodySchema,
  homeRouter: optionalObjectBodySchema,
  identityRouter: optionalObjectBodySchema,
  issuesRouter: optionalObjectBodySchema,
  knowledgeRecordsRouter: optionalObjectBodySchema,
  monitoringRouter: optionalObjectBodySchema,
  optionListsRouter: optionalObjectBodySchema,
  platformRouter: optionalObjectBodySchema,
  requestsRouter: optionalObjectBodySchema,
  resourceCollectionsRouter: optionalObjectBodySchema,
  secretsRouter: optionalObjectBodySchema,
  skillsRouter: optionalObjectBodySchema,
  userPreferencesRouter: optionalObjectBodySchema,
} as const;

export type ContractDomain = keyof typeof domainBodySchemas;

export function operationBodySchema(domain: ContractDomain, method: string, routePath: string): z.ZodType {
  if (
    domain === "catalogTopologyRouter" &&
    method === "patch" &&
    routePath === "/deployments/:deploymentId/publications/:publicationId"
  ) {
    return z.object({ status: z.enum(PUBLICATION_STATUSES) }).strict();
  }
  if (domain === "knowledgeRecordsRouter" && method === "post" && routePath === "/documents/:id/convert") {
    return documentConversionBodySchema;
  }
  if (domain === "oauthRouter" && method === "post") {
    const query = z.string().min(1).max(16384);
    return routePath === "/decision"
      ? z.object({ query, accept: z.boolean(), workspaceId: z.string().min(1).max(128).optional() }).strict()
      : z.object({ query }).strict();
  }
  if (domain === "issuesRouter" && method === "post" && routePath === "/") {
    return issueCreateBodySchema;
  }
  if (domain === "issuesRouter" && method === "post" && routePath === "/taxonomy/transfer") {
    return taxonomyTransferBodySchema;
  }
  return method === "get" ? z.unknown() : domainBodySchemas[domain];
}

export function operationResponseSchema(domain: ContractDomain, method: string, routePath: string): z.ZodType {
  if (
    domain === "issuesRouter" &&
    ((method === "post" && routePath === "/") || (method === "get" && routePath === "/:id"))
  ) {
    return issueResponseSchema;
  }
  if (
    domain === "requestsRouter" &&
    ((method === "post" && routePath === "/") || (method === "get" && routePath === "/:id"))
  ) {
    return demandResponseSchema;
  }
  if (
    domain === "monitoringRouter" &&
    ((["post", "get", "patch"].includes(method) &&
      ["/templates", "/templates/:templateId"].includes(routePath) &&
      !(method === "get" && routePath === "/templates")) ||
      /^\/templates\/:templateId\/versions\/:version\/(activate|deactivate)$/u.test(routePath) ||
      (method === "delete" && routePath === "/templates/:templateId/versions/:version"))
  ) {
    return monitoringTemplateResponseSchema;
  }
  if (domain === "secretsRouter" && routePath === "/:secretId" && method === "get") {
    return secretResponseSchema;
  }
  return publicObjectSchema;
}
