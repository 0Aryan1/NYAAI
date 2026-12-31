import { relations } from "drizzle-orm/relations";
import { colleges, metadataChecks, sources, ingestRuns, users, inviteAllowlist, consents, templates, courses, lectures, slides, slideVersions, researchRuns, researchQuestions, evidenceItems, citations, legalConcepts, conceptLinks, lectureInputs, coverageItems, courseUnits, caseTreatments, uploads, teacherProfiles, libraryGaps, chunks, sourceCopies, sourceIdentifiers, sourceLinks, duplicatePairs, aiBatches, lawMappings, lawMappingItems, libraryGapAskers, aiBatchItems, ingestRunItems } from "./schema";

export const metadataChecksRelations = relations(metadataChecks, ({one}) => ({
	college: one(colleges, {
		fields: [metadataChecks.collegeId],
		references: [colleges.id]
	}),
	source: one(sources, {
		fields: [metadataChecks.sourceId],
		references: [sources.id]
	}),
	ingestRun: one(ingestRuns, {
		fields: [metadataChecks.loadRunId],
		references: [ingestRuns.id]
	}),
	user: one(users, {
		fields: [metadataChecks.decidedBy],
		references: [users.id]
	}),
}));

export const collegesRelations = relations(colleges, ({many}) => ({
	metadataChecks: many(metadataChecks),
	inviteAllowlists: many(inviteAllowlist),
	users: many(users),
	libraryGaps: many(libraryGaps),
	duplicatePairs: many(duplicatePairs),
	aiBatches: many(aiBatches),
}));

export const sourcesRelations = relations(sources, ({one, many}) => ({
	metadataChecks: many(metadataChecks),
	user: one(users, {
		fields: [sources.ownerId],
		references: [users.id]
	}),
	source: one(sources, {
		fields: [sources.maybeSameAs],
		references: [sources.id],
		relationName: "sources_maybeSameAs_sources_id"
	}),
	sources: many(sources, {
		relationName: "sources_maybeSameAs_sources_id"
	}),
	ingestRun: one(ingestRuns, {
		fields: [sources.loadRunId],
		references: [ingestRuns.id]
	}),
	conceptLinks: many(conceptLinks),
	caseTreatments_citedSourceId: many(caseTreatments, {
		relationName: "caseTreatments_citedSourceId_sources_id"
	}),
	caseTreatments_citingSourceId: many(caseTreatments, {
		relationName: "caseTreatments_citingSourceId_sources_id"
	}),
	chunks_sourceId: many(chunks, {
		relationName: "chunks_sourceId_sources_id"
	}),
	chunks_changedBy: many(chunks, {
		relationName: "chunks_changedBy_sources_id"
	}),
	sourceCopies: many(sourceCopies),
	sourceIdentifiers: many(sourceIdentifiers),
	sourceLinks_fromSource: many(sourceLinks, {
		relationName: "sourceLinks_fromSource_sources_id"
	}),
	sourceLinks_toSource: many(sourceLinks, {
		relationName: "sourceLinks_toSource_sources_id"
	}),
	duplicatePairs_keepId: many(duplicatePairs, {
		relationName: "duplicatePairs_keepId_sources_id"
	}),
	duplicatePairs_otherId: many(duplicatePairs, {
		relationName: "duplicatePairs_otherId_sources_id"
	}),
}));

export const ingestRunsRelations = relations(ingestRuns, ({one, many}) => ({
	metadataChecks: many(metadataChecks),
	sources: many(sources),
	sourceCopies: many(sourceCopies),
	sourceLinks: many(sourceLinks),
	ingestRun: one(ingestRuns, {
		fields: [ingestRuns.retryOf],
		references: [ingestRuns.id],
		relationName: "ingestRuns_retryOf_ingestRuns_id"
	}),
	ingestRuns: many(ingestRuns, {
		relationName: "ingestRuns_retryOf_ingestRuns_id"
	}),
	aiBatches: many(aiBatches),
	ingestRunItems: many(ingestRunItems),
}));

export const usersRelations = relations(users, ({one, many}) => ({
	metadataChecks: many(metadataChecks),
	inviteAllowlists: many(inviteAllowlist),
	consents: many(consents),
	templates: many(templates),
	courses: many(courses),
	sources: many(sources),
	lectures: many(lectures),
	college: one(colleges, {
		fields: [users.collegeId],
		references: [colleges.id]
	}),
	teacherProfiles: many(teacherProfiles),
	libraryGaps: many(libraryGaps),
	duplicatePairs: many(duplicatePairs),
	libraryGapAskers: many(libraryGapAskers),
}));

export const inviteAllowlistRelations = relations(inviteAllowlist, ({one}) => ({
	college: one(colleges, {
		fields: [inviteAllowlist.collegeId],
		references: [colleges.id]
	}),
	user: one(users, {
		fields: [inviteAllowlist.invitedBy],
		references: [users.id]
	}),
}));

export const consentsRelations = relations(consents, ({one}) => ({
	user: one(users, {
		fields: [consents.ownerId],
		references: [users.id]
	}),
}));

export const templatesRelations = relations(templates, ({one, many}) => ({
	user: one(users, {
		fields: [templates.ownerId],
		references: [users.id]
	}),
	teacherProfiles: many(teacherProfiles),
}));

export const coursesRelations = relations(courses, ({one, many}) => ({
	user: one(users, {
		fields: [courses.ownerId],
		references: [users.id]
	}),
	courseUnits: many(courseUnits),
	lectures: many(lectures),
}));

export const slidesRelations = relations(slides, ({one, many}) => ({
	lecture: one(lectures, {
		fields: [slides.lectureId],
		references: [lectures.id]
	}),
	slideVersions: many(slideVersions),
}));

export const lecturesRelations = relations(lectures, ({one, many}) => ({
	slides: many(slides),
	citations: many(citations),
	lectureInputs: many(lectureInputs),
	coverageItems: many(coverageItems),
	user: one(users, {
		fields: [lectures.ownerId],
		references: [users.id]
	}),
	course: one(courses, {
		fields: [lectures.courseId],
		references: [courses.id]
	}),
	courseUnit: one(courseUnits, {
		fields: [lectures.unitId],
		references: [courseUnits.id]
	}),
}));

export const slideVersionsRelations = relations(slideVersions, ({one}) => ({
	slide: one(slides, {
		fields: [slideVersions.slideId],
		references: [slides.id]
	}),
}));

export const researchQuestionsRelations = relations(researchQuestions, ({one, many}) => ({
	researchRun: one(researchRuns, {
		fields: [researchQuestions.runId],
		references: [researchRuns.id]
	}),
	evidenceItems: many(evidenceItems),
}));

export const researchRunsRelations = relations(researchRuns, ({many}) => ({
	researchQuestions: many(researchQuestions),
	evidenceItems: many(evidenceItems),
}));

export const evidenceItemsRelations = relations(evidenceItems, ({one}) => ({
	researchRun: one(researchRuns, {
		fields: [evidenceItems.runId],
		references: [researchRuns.id]
	}),
	researchQuestion: one(researchQuestions, {
		fields: [evidenceItems.questionId],
		references: [researchQuestions.id]
	}),
}));

export const citationsRelations = relations(citations, ({one, many}) => ({
	lecture: one(lectures, {
		fields: [citations.lectureId],
		references: [lectures.id]
	}),
	coverageItems: many(coverageItems),
}));

export const legalConceptsRelations = relations(legalConcepts, ({one, many}) => ({
	legalConcept: one(legalConcepts, {
		fields: [legalConcepts.parentId],
		references: [legalConcepts.id],
		relationName: "legalConcepts_parentId_legalConcepts_id"
	}),
	legalConcepts: many(legalConcepts, {
		relationName: "legalConcepts_parentId_legalConcepts_id"
	}),
	conceptLinks: many(conceptLinks),
}));

export const conceptLinksRelations = relations(conceptLinks, ({one}) => ({
	legalConcept: one(legalConcepts, {
		fields: [conceptLinks.conceptId],
		references: [legalConcepts.id]
	}),
	source: one(sources, {
		fields: [conceptLinks.sourceId],
		references: [sources.id]
	}),
}));

export const lectureInputsRelations = relations(lectureInputs, ({one}) => ({
	lecture: one(lectures, {
		fields: [lectureInputs.lectureId],
		references: [lectures.id]
	}),
}));

export const coverageItemsRelations = relations(coverageItems, ({one}) => ({
	lecture: one(lectures, {
		fields: [coverageItems.lectureId],
		references: [lectures.id]
	}),
	citation: one(citations, {
		fields: [coverageItems.coveredBy],
		references: [citations.id]
	}),
}));

export const courseUnitsRelations = relations(courseUnits, ({one, many}) => ({
	course: one(courses, {
		fields: [courseUnits.courseId],
		references: [courses.id]
	}),
	lectures: many(lectures),
}));

export const caseTreatmentsRelations = relations(caseTreatments, ({one}) => ({
	source_citedSourceId: one(sources, {
		fields: [caseTreatments.citedSourceId],
		references: [sources.id],
		relationName: "caseTreatments_citedSourceId_sources_id"
	}),
	source_citingSourceId: one(sources, {
		fields: [caseTreatments.citingSourceId],
		references: [sources.id],
		relationName: "caseTreatments_citingSourceId_sources_id"
	}),
}));

export const uploadsRelations = relations(uploads, ({one, many}) => ({
	upload_replaces: one(uploads, {
		fields: [uploads.replaces],
		references: [uploads.id],
		relationName: "uploads_replaces_uploads_id"
	}),
	uploads_replaces: many(uploads, {
		relationName: "uploads_replaces_uploads_id"
	}),
	upload_replacedBy: one(uploads, {
		fields: [uploads.replacedBy],
		references: [uploads.id],
		relationName: "uploads_replacedBy_uploads_id"
	}),
	uploads_replacedBy: many(uploads, {
		relationName: "uploads_replacedBy_uploads_id"
	}),
}));

export const teacherProfilesRelations = relations(teacherProfiles, ({one}) => ({
	user: one(users, {
		fields: [teacherProfiles.ownerId],
		references: [users.id]
	}),
	template: one(templates, {
		fields: [teacherProfiles.templateId],
		references: [templates.id]
	}),
}));

export const libraryGapsRelations = relations(libraryGaps, ({one, many}) => ({
	college: one(colleges, {
		fields: [libraryGaps.collegeId],
		references: [colleges.id]
	}),
	user: one(users, {
		fields: [libraryGaps.resolvedBy],
		references: [users.id]
	}),
	libraryGapAskers: many(libraryGapAskers),
}));

export const chunksRelations = relations(chunks, ({one, many}) => ({
	source_sourceId: one(sources, {
		fields: [chunks.sourceId],
		references: [sources.id],
		relationName: "chunks_sourceId_sources_id"
	}),
	chunk: one(chunks, {
		fields: [chunks.parentId],
		references: [chunks.id],
		relationName: "chunks_parentId_chunks_id"
	}),
	chunks: many(chunks, {
		relationName: "chunks_parentId_chunks_id"
	}),
	source_changedBy: one(sources, {
		fields: [chunks.changedBy],
		references: [sources.id],
		relationName: "chunks_changedBy_sources_id"
	}),
	sourceLinks_fromChunk: many(sourceLinks, {
		relationName: "sourceLinks_fromChunk_chunks_id"
	}),
	sourceLinks_toUnit: many(sourceLinks, {
		relationName: "sourceLinks_toUnit_chunks_id"
	}),
}));

export const sourceCopiesRelations = relations(sourceCopies, ({one}) => ({
	source: one(sources, {
		fields: [sourceCopies.sourceId],
		references: [sources.id]
	}),
	ingestRun: one(ingestRuns, {
		fields: [sourceCopies.loadRunId],
		references: [ingestRuns.id]
	}),
}));

export const sourceIdentifiersRelations = relations(sourceIdentifiers, ({one}) => ({
	source: one(sources, {
		fields: [sourceIdentifiers.sourceId],
		references: [sources.id]
	}),
}));

export const sourceLinksRelations = relations(sourceLinks, ({one}) => ({
	source_fromSource: one(sources, {
		fields: [sourceLinks.fromSource],
		references: [sources.id],
		relationName: "sourceLinks_fromSource_sources_id"
	}),
	chunk_fromChunk: one(chunks, {
		fields: [sourceLinks.fromChunk],
		references: [chunks.id],
		relationName: "sourceLinks_fromChunk_chunks_id"
	}),
	source_toSource: one(sources, {
		fields: [sourceLinks.toSource],
		references: [sources.id],
		relationName: "sourceLinks_toSource_sources_id"
	}),
	chunk_toUnit: one(chunks, {
		fields: [sourceLinks.toUnit],
		references: [chunks.id],
		relationName: "sourceLinks_toUnit_chunks_id"
	}),
	ingestRun: one(ingestRuns, {
		fields: [sourceLinks.loadRunId],
		references: [ingestRuns.id]
	}),
}));

export const duplicatePairsRelations = relations(duplicatePairs, ({one}) => ({
	college: one(colleges, {
		fields: [duplicatePairs.collegeId],
		references: [colleges.id]
	}),
	source_keepId: one(sources, {
		fields: [duplicatePairs.keepId],
		references: [sources.id],
		relationName: "duplicatePairs_keepId_sources_id"
	}),
	source_otherId: one(sources, {
		fields: [duplicatePairs.otherId],
		references: [sources.id],
		relationName: "duplicatePairs_otherId_sources_id"
	}),
	user: one(users, {
		fields: [duplicatePairs.decidedBy],
		references: [users.id]
	}),
}));

export const aiBatchesRelations = relations(aiBatches, ({one, many}) => ({
	college: one(colleges, {
		fields: [aiBatches.collegeId],
		references: [colleges.id]
	}),
	ingestRun: one(ingestRuns, {
		fields: [aiBatches.loadRunId],
		references: [ingestRuns.id]
	}),
	aiBatchItems: many(aiBatchItems),
}));

export const lawMappingItemsRelations = relations(lawMappingItems, ({one}) => ({
	lawMapping: one(lawMappings, {
		fields: [lawMappingItems.mappingId],
		references: [lawMappings.id]
	}),
}));

export const lawMappingsRelations = relations(lawMappings, ({many}) => ({
	lawMappingItems: many(lawMappingItems),
}));

export const libraryGapAskersRelations = relations(libraryGapAskers, ({one}) => ({
	libraryGap: one(libraryGaps, {
		fields: [libraryGapAskers.gapId],
		references: [libraryGaps.id]
	}),
	user: one(users, {
		fields: [libraryGapAskers.ownerId],
		references: [users.id]
	}),
}));

export const aiBatchItemsRelations = relations(aiBatchItems, ({one}) => ({
	aiBatch: one(aiBatches, {
		fields: [aiBatchItems.batchId],
		references: [aiBatches.id]
	}),
}));

export const ingestRunItemsRelations = relations(ingestRunItems, ({one}) => ({
	ingestRun: one(ingestRuns, {
		fields: [ingestRunItems.runId],
		references: [ingestRuns.id]
	}),
}));