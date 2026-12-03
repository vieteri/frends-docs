// Shared UI types. Data types come from convex/_generated/dataModel.


// Extracted endpoint information from OpenAPI spec
export interface ExtractedEndpoint {
  path: string;
  method: string;
  summary?: string;
  description?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  parameters?: any[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  requestBody?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  responses: Record<string, any>;
  tags?: string[];
}

