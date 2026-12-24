// SI-1 (OGC-ADR-086): the stores the OGC API tests use to run IIOS with Microsoft and e-mail codes.
export { memoryIdentityStore } from "./identity.js";
export { memoryMsTenants, type MicrosoftVerifier } from "./microsoft.js";
export { memoryEmailCodes, type Mailer } from "./emailCode.js";
