import "postgraphile/adaptors/pg";
import type { DBOSClient } from "@dbos-inc/dbos-sdk";

declare global {
  namespace Grafast {
    interface Context {
      dbos?: DBOSClient;
    }
  }
}
