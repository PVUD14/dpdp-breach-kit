import { describe, expect, it } from "vitest";
import { baseIncident, minimalIncident } from "./fixtures";
import { emptyResponse } from "../src/core/response";
import { noticeTemplateLanguages, previewNoticeTemplate } from "../src/generators/noticeTemplates";

describe("affected-person notice templates", () => {
  for (const language of noticeTemplateLanguages) {
    it(`renders recorded facts verbatim in the ${language} template and marks practice`, () => {
      const incident = baseIncident();
      incident.response = emptyResponse();
      incident.response.practice = { scenario: "demo", step: 0, startedAt: "2026-11-30T09:00:00+05:30" };
      const text = previewNoticeTemplate(incident, language);
      expect(text).toContain(incident.description.nature);
      expect(text).toContain(incident.description.consequencesForPrincipals);
      expect(text).toContain(incident.mitigation.implemented![0]);
      expect(text).toContain("FICTIONAL PRACTICE");
    });
  }
  it("keeps missing and explicitly empty mitigation facts distinct", () => {
    const incident = minimalIncident();
    incident.mitigation.implemented = [];
    expect(previewNoticeTemplate(incident, "Hindi")).toContain("ऐसा कोई उपाय दर्ज नहीं है।");
    expect(previewNoticeTemplate(incident, "Hindi")).toContain("[जानकारी की पुष्टि बाकी है]");
    expect(previewNoticeTemplate(incident, "English")).toContain("[Fact to confirm]");
  });
});
