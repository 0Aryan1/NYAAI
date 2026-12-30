/** The library team's screens: judgments, law texts, uploads, gaps, topics, old → new law, wrong-fact reports. */
import {
  CreateSourceResponse,
  GapLookupResponse,
  IndiaCodeCandidates,
  SourceStatus,
  type AddFromIndiaCode,
  type JudgmentTab,
  type LawTextTab,
  type CreateSourceRequest,
  JobStarted,
  LawText,
  LawTextList,
  LawMapping,
  LawMappingList,
  LibraryGap,
  LibraryOverview,
  LibraryGapList,
  ReportQueue,
  ResolveReportResponse,
  ReviewJudgment,
  ReviewJudgmentList,
  SavedConcept,
  TopicCases,
  TopicCoverage,
  type AddKeySection,
  type SaveConcept,
  UploadJudgmentResponse,
  UploadJudgmentStatus,
  type ParaRole,
  type ResolveReport,
  type SaveLawMapping,
  type SetCaseStatus,
  type UpdateGapRequest,
  type UploadJudgmentQuery,
} from '@nyaai/shared';
import { call, sendFile } from './http';
import { withQuery } from './paging';

export const libraryApi = {
  /** What is waiting on each of the library team's desks (the library home). */
  libraryOverview: () => call('GET', '/library/overview', { parse: (v) => LibraryOverview.parse(v) }),
  /** A page of judgments (keyset): a tab and words, and the cursor of the page before (null for the first). */
  reviewJudgments: (p: { tab: JudgmentTab; q?: string; cursor?: string | null; limit?: number }) =>
    call('GET', withQuery('/library/judgments', p), { parse: (v) => ReviewJudgmentList.parse(v) }),
  reviewJudgment: (id: string) => call('GET', `/library/judgments/${id}`, { parse: (v) => ReviewJudgment.parse(v) }),
  /** Her label for a paragraph; with `opinion`, also whose opinion it is (the reading, confirmed by her check). */
  setParagraphRole: (chunkId: string, role: ParaRole, opinion?: string) =>
    call<void>('PATCH', `/library/paragraphs/${chunkId}`, { body: opinion ? { role, opinion } : { role } }),
  rolesChecked: (id: string) => call<void>('POST', `/library/judgments/${id}/roles-checked`),
  approveJudgment: (id: string) => call<void>('POST', `/library/judgments/${id}/approve`),
  sameCase: ({ id, same }: { id: string; same: boolean }) =>
    call<void>('POST', `/library/judgments/${id}/same-case`, { body: { same } }),
  setCaseStatus: (id: string, body: SetCaseStatus) => call<void>('POST', `/library/judgments/${id}/status`, { body }),
  /** A page of law texts (keyset): a tab and words, and the cursor of the page before. */
  lawTexts: (p: { tab: LawTextTab; q?: string; cursor?: string | null; limit?: number }) =>
    call('GET', withQuery('/library/law-texts', p), { parse: (v) => LawTextList.parse(v) }),
  lawText: (id: string) => call('GET', `/library/law-texts/${id}`, { parse: (v) => LawText.parse(v) }),
  approveLawText: (id: string) => call<void>('POST', `/library/law-texts/${id}/approve`),
  lawTextChecked: (id: string) => call<void>('POST', `/library/law-texts/${id}/checked`),
  reloadLawText: (id: string) => call('POST', `/library/law-texts/${id}/reload`, { parse: (v) => JobStarted.parse(v) }),
  /** Any shared source (a law text or a judgment) leaves the library, with her reason; it can be put back. */
  retireSource: ({ id, reason }: { id: string; reason: string }) =>
    call<void>('POST', `/library/sources/${id}/retire`, { body: { reason } }),
  restoreSource: (id: string) => call<void>('POST', `/library/sources/${id}/restore`),
  /** Stages 5–7 again for a source left in "processing" (a lookup or load that stopped half-way). */
  finishSource: (id: string) => call('POST', `/library/sources/${id}/finish`, { parse: (v) => JobStarted.parse(v) }),
  sourceStatus: (id: string) => call('GET', `/library/sources/${id}`, { parse: (v) => SourceStatus.parse(v) }),
  indiaCode: (q: string) =>
    call('GET', `/library/india-code?q=${encodeURIComponent(q)}`, { parse: (v) => IndiaCodeCandidates.parse(v) }),
  addFromIndiaCode: (body: AddFromIndiaCode) =>
    call('POST', '/library/law-texts/india-code', { body, parse: (v) => CreateSourceResponse.parse(v) }),
  /** A law text from a link she pastes (India Code, the e-Gazette, or another official site). */
  createSource: (body: CreateSourceRequest) =>
    call('POST', '/library/sources', { body, parse: (v) => CreateSourceResponse.parse(v) }),
  /** A judgment PDF as the request body; its details travel in the query string. */
  uploadJudgment: (query: UploadJudgmentQuery, file: File) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== '') params.set(k, String(v));
    return sendFile(`/library/uploads/judgment?${params.toString()}`, file, 'application/pdf', (v) =>
      UploadJudgmentResponse.parse(v),
    );
  },
  uploadStatus: (jobId: string) =>
    call('GET', `/library/uploads/${encodeURIComponent(jobId)}`, { parse: (v) => UploadJudgmentStatus.parse(v) }),
  libraryGaps: (state: 'waiting' | 'answered' | 'all', cursor: string | null = null) =>
    call('GET', withQuery('/library/gaps', { state, cursor }), { parse: (v) => LibraryGapList.parse(v) }),
  lookupGap: (id: string) => call('POST', `/library/gaps/${id}/lookup`, { parse: (v) => GapLookupResponse.parse(v) }),
  updateGap: (id: string, body: UpdateGapRequest) =>
    call('PATCH', `/library/gaps/${id}`, { body, parse: (v) => LibraryGap.parse(v) }),
  topicCases: (show: 'unconfirmed' | 'all', cursor: string | null = null) =>
    call('GET', withQuery('/library/topics', { show, cursor }), { parse: (v) => TopicCases.parse(v) }),
  confirmTopicCase: (conceptId: string, sourceId: string) =>
    call<void>('POST', `/library/topics/${conceptId}/cases/${sourceId}/confirm`),
  unconfirmTopicCase: (conceptId: string, sourceId: string) =>
    call<void>('DELETE', `/library/topics/${conceptId}/cases/${sourceId}/confirm`),
  removeTopicCase: (conceptId: string, sourceId: string) =>
    call<void>('DELETE', `/library/topics/${conceptId}/cases/${sourceId}`),
  restoreTopicCase: (conceptId: string, sourceId: string) =>
    call<void>('POST', `/library/topics/${conceptId}/cases/${sourceId}`),
  topicCoverage: (p: { subject?: string; q?: string; id?: string; cursor?: string | null; limit?: number } = {}) =>
    call('GET', withQuery('/library/topics/coverage', p), { parse: (v) => TopicCoverage.parse(v) }),
  createConcept: (body: SaveConcept) =>
    call('POST', '/library/concepts', { body, parse: (v) => SavedConcept.parse(v) }),
  updateConcept: (id: string, body: SaveConcept) => call<void>('PATCH', `/library/concepts/${id}`, { body }),
  addKeySection: (conceptId: string, body: AddKeySection) =>
    call<void>('POST', `/library/concepts/${conceptId}/sections`, { body }),
  removeKeySection: (conceptId: string, chunkId: string) =>
    call<void>('DELETE', `/library/concepts/${conceptId}/sections/${chunkId}`),
  /** A judgment she chose becomes a confirmed leading case of the topic. */
  addLeadingCase: (conceptId: string, sourceId: string) =>
    call<void>('POST', `/library/concepts/${conceptId}/cases/${sourceId}`),
  lawMappings: (show: 'unsigned' | 'all', cursor: string | null = null) =>
    call('GET', withQuery('/library/mappings', { show, cursor }), { parse: (v) => LawMappingList.parse(v) }),
  addLawMapping: (body: SaveLawMapping) =>
    call('POST', '/library/mappings', { body, parse: (v) => LawMapping.parse(v) }),
  editLawMapping: (id: string, body: SaveLawMapping) =>
    call('PATCH', `/library/mappings/${id}`, { body, parse: (v) => LawMapping.parse(v) }),
  signLawMapping: (id: string) => call('POST', `/library/mappings/${id}/sign`, { parse: (v) => LawMapping.parse(v) }),
  unsignLawMapping: (id: string) =>
    call('DELETE', `/library/mappings/${id}/sign`, { parse: (v) => LawMapping.parse(v) }),
  removeLawMapping: (id: string) => call<void>('DELETE', `/library/mappings/${id}`),
  reportQueue: (state: 'open' | 'resolved', cursor: string | null = null) =>
    call('GET', withQuery('/library/reports', { state, cursor }), { parse: (v) => ReportQueue.parse(v) }),
  resolveReport: (id: string, body: ResolveReport) =>
    call('POST', `/library/reports/${id}/resolve`, { body, parse: (v) => ResolveReportResponse.parse(v) }),
};

/** Everything under `reviewAll` is the library team's; each screen's lists have their own prefix. */
export const libraryKeys = {
  reviewAll: ['review'] as const,
  libraryOverview: ['review', 'overview'] as const,
  reviewJudgmentsAll: ['review', 'judgments'] as const,
  reviewJudgments: (tab: string, q: string) => ['review', 'judgments', 'list', tab, q] as const,
  /** A search for a picker (a judgment to replace, a case to link): its own key, never a page of the desk's list. */
  judgmentSearch: (q: string) => ['review', 'judgments', 'search', q] as const,
  reviewJudgment: (id: string) => ['review', 'judgment', id] as const,
  uploadStatus: (jobId: string) => ['review', 'upload', jobId] as const,
  lawTextsAll: ['review', 'lawTexts'] as const,
  lawTexts: (tab: string, q: string) => ['review', 'lawTexts', 'list', tab, q] as const,
  lawTextSearch: (q: string) => ['review', 'lawTexts', 'search', q] as const,
  lawText: (id: string) => ['review', 'lawTexts', 'one', id] as const,
  indiaCode: (q: string) => ['review', 'indiaCode', q] as const,
  gapsAll: ['review', 'gaps'] as const,
  gaps: (state: string) => ['review', 'gaps', state] as const,
  topicCasesAll: ['review', 'topics'] as const,
  topicCases: (show: string) => ['review', 'topics', 'cases', show] as const,
  topicCoverageAll: ['review', 'topics', 'coverage'] as const,
  topicCoverage: (subject: string, q: string) => ['review', 'topics', 'coverage', 'list', subject, q] as const,
  topicCoverageOne: (id: string) => ['review', 'topics', 'coverage', 'one', id] as const,
  lawMappingsAll: ['review', 'mappings'] as const,
  lawMappings: (show: string) => ['review', 'mappings', show] as const,
  reportQueue: (state: string) => ['review', 'reports', state] as const,
};
