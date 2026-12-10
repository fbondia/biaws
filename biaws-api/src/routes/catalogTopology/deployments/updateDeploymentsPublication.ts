import type { Router, Request, Response } from "express";
import { requireAllPermissions } from "../../../auth/authorizationMiddleware.js";
import { getDeployment, mutateDeploymentPublication } from "../../../repositories/deployments/index.js";
import { sendNotFound, scopedApplicationEntity, auditMutation, asyncHandler } from "../helpers.js";

export function registerUpdateDeploymentsPublication(router: Router) {
  router.patch(
    "/deployments/:deploymentId/publications/:publicationId",
    requireAllPermissions("deployments.update"),
    asyncHandler(async (req: Request, res: Response) => {
      const before = await scopedApplicationEntity(req, "deployments.update", getDeployment, req.params.deploymentId);
      if (!before) return sendNotFound(res, "deployment");
      const after = await mutateDeploymentPublication(
        before,
        String(req.params.publicationId),
        req.body.status,
        req.actor,
      );
      await auditMutation({ req, type: "deployment", action: "publication.updated", before, after });
      res.json({ deployment: after });
    }),
  );
}
