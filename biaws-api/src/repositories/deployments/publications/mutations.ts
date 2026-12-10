import type { Actor } from "../../../types/http.js";
import type { DeploymentDocument, DeploymentSource } from "../../../types/topology.js";
import { getDeployment } from "../queries.js";
import { deployedPublicationFields, legacyPublications, normalizePublication } from "./normalization.js";
import { MAX_HISTORY_ITEMS } from "../constants.js";
import { validateDeploymentRelationships } from "../context.js";
import { randomUUID } from "node:crypto";
import { actorId } from "../../shared/topology/lifecycle.js";
import { createCatalogError } from "../../shared/topology/errors.js";
import { normalizeDocument } from "../../shared/topology/normalization.js";
import { getTopologyCollections } from "../../shared/topology/storage.js";
import { requireOperationalApplication } from "../../shared/topology/context.js";

export async function recordDeploymentPublication(
  deploymentId: string | string[],
  payload: Record<string, unknown> = {},
  actor: Partial<Actor> = {},
) {
  const current = await getDeployment(deploymentId);
  if (!current) {
    throw createCatalogError(404, "DEPLOYMENT_NOT_FOUND", "Deployment not found");
  }
  if (current.status === "archived") {
    throw createCatalogError(409, "DEPLOYMENT_ARCHIVED", "Deployment is archived");
  }
  const storedPublications = Array.isArray(current.publications) ? current.publications : null;
  const materializesLegacyHistory =
    (!storedPublications || storedPublications.length === 0) &&
    Boolean(current.version || current.source?.revision || current.deployedAt);
  const currentPublications = materializesLegacyHistory
    ? legacyPublications({ ...current, publications: undefined })
    : storedPublications || [];
  if (currentPublications.length >= MAX_HISTORY_ITEMS) {
    throw createCatalogError(
      409,
      "DEPLOYMENT_PUBLICATION_LIMIT",
      `publications cannot contain more than ${MAX_HISTORY_ITEMS} items`,
    );
  }
  const application = await requireOperationalApplication(current.applicationId, {
    active: true,
    workspaceId: current.workspaceId,
  });
  const publication = normalizePublication(
    {
      ...payload,
      repositoryId: payload.repositoryId || current.repositoryId,
    },
    currentPublications.length,
    {
      actor,
      id: randomUUID(),
      recordedAt: new Date(),
    },
  );
  await validateDeploymentRelationships(application, {
    ...current,
    publications: [...currentPublications, publication],
  });

  const canAppendToStoredHistory = storedPublications !== null && !materializesLegacyHistory;
  const set: {
    updatedAt: Date;
    updatedBy: string;
    version?: string;
    source?: DeploymentSource;
    deployedAt?: Date | null;
  } = {
    updatedAt: new Date(),
    updatedBy: actorId(actor),
  };
  if (publication.status === "deployed") {
    set.version = publication.version;
    set.source = {
      repositoryId: current.repositoryId || null,
      revision: publication.revision,
    };
    set.deployedAt = publication.publishedAt;
  }
  let historyFilter;
  if (canAppendToStoredHistory) historyFilter = { [`publications.${MAX_HISTORY_ITEMS - 1}`]: { $exists: false } };
  else if (storedPublications) historyFilter = { publications: { $size: 0 } };
  else historyFilter = { publications: { $exists: false } };
  const { deployments } = await getTopologyCollections();
  const result = await deployments.updateOne(
    {
      id: current.id,
      workspaceId: current.workspaceId,
      applicationId: current.applicationId,
      status: { $ne: "archived" },
      ...historyFilter,
    },
    canAppendToStoredHistory
      ? { $push: { publications: publication }, $set: set }
      : {
          $set: {
            ...set,
            publications: [...currentPublications, publication],
          },
        },
  );
  if (!result.matchedCount) {
    throw createCatalogError(
      409,
      "DEPLOYMENT_PUBLICATION_CONFLICT",
      "Deployment changed concurrently or reached the publication limit; reload and try again",
    );
  }
  return getDeployment(current.id);
}

export async function mutateDeploymentPublication(
  current: DeploymentDocument,
  publicationId: string,
  status: string | null,
  actor: Partial<Actor> = {},
) {
  if (current.status === "archived") {
    throw createCatalogError(409, "DEPLOYMENT_ARCHIVED", "Deployment is archived");
  }
  const history = legacyPublications(current);
  const index = history.findIndex(({ id }) => id === publicationId);
  if (index < 0) {
    throw createCatalogError(404, "DEPLOYMENT_PUBLICATION_NOT_FOUND", "Publication not found");
  }
  await requireOperationalApplication(current.applicationId, {
    active: true,
    workspaceId: current.workspaceId,
  });

  const publications = history.slice();
  if (status === null) publications.splice(index, 1);
  else publications[index] = { ...publications[index], status };

  const { deployments } = await getTopologyCollections();
  const updated = await deployments.findOneAndUpdate(
    {
      id: current.id,
      workspaceId: current.workspaceId,
      applicationId: current.applicationId,
      status: { $ne: "archived" },
      updatedAt: current.updatedAt ?? { $exists: false },
      publications: current.publications === undefined ? { $exists: false } : { $eq: current.publications },
    },
    {
      $set: {
        publications,
        ...deployedPublicationFields(publications, current.repositoryId ?? current.source?.repositoryId ?? null),
        updatedAt: new Date(),
        updatedBy: actorId(actor),
      },
    },
    { returnDocument: "after" },
  );
  if (!updated) {
    throw createCatalogError(
      409,
      "DEPLOYMENT_PUBLICATION_CONFLICT",
      "Deployment changed concurrently; reload and try again",
    );
  }
  return normalizeDocument(updated);
}
