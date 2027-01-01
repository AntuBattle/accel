import { Type } from "typebox";
import { stringEnum } from "../session/tools";

/** The feature parts of the task tools' parameters (docs/runbooks.md, "The Features panel"). */
export const SPEC_PATH_PARAM = Type.Optional(
  Type.String({
    description:
      // i18n-exempt: served to the first mate's tool, never shown to a person
      "A feature parent task's spec file, as a repository path such as docs/specs/login.md: the Features panel lists the task and reads that file alone.",
  }),
);

/** start_plan's feature_branch (`startFeaturePlan`). */
export const FEATURE_BRANCH_PARAM = Type.Optional(
  Type.Object({
    name: Type.String(),
    pieces: stringEnum(["together", "together-ask"]),
  }),
);
