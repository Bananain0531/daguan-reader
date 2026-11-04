import {sqliteTable, text, integer, primaryKey, index, uniqueIndex, foreignKey} from 'drizzle-orm/sqlite-core';

export const libraryBooks = sqliteTable('library_books', {
  ownerId: text('owner_id').notNull(),
  id: text('id').notNull(),
  title: text('title').notNull(),
  author: text('author').notNull(),
  format: text('format').notNull(),
  chapterCount: integer('chapter_count').notNull(),
  objectKey: text('object_key'),
  deleted: integer('deleted', {mode: 'boolean'}).notNull().default(false),
  chapterIndex: integer('chapter_index').notNull().default(0),
  pageIndex: integer('page_index').notNull().default(0),
  progress: integer('progress').notNull().default(0),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
}, table => [
  primaryKey({columns: [table.ownerId, table.id]}),
  index('idx_library_books_owner_updated').on(table.ownerId, table.updatedAt),
]);

export const readingAnalysisSettings = sqliteTable('reading_analysis_settings', {
  ownerId: text('owner_id').primaryKey(),
  settingsJson: text('settings_json').notNull(),
  updatedAt: integer('updated_at').notNull(),
});
export const readingAnalysisCutoffs = sqliteTable('reading_analysis_cutoffs', {
  ownerId: text('owner_id').notNull(), bookId: text('book_id').notNull(),
  chapterIndex: integer('chapter_index').notNull(), paragraphIndex: integer('paragraph_index').notNull(),
  updatedAt: integer('updated_at').notNull(),
}, table => [primaryKey({columns: [table.ownerId, table.bookId]})]);

export const readingAnalysisCache = sqliteTable('reading_analysis_cache', {
  ownerId:text('owner_id').notNull(),bookId:text('book_id').notNull(),cacheKey:text('cache_key').notNull(),
  resultJson:text('result_json').notNull(),expiresAt:integer('expires_at').notNull(),
}, table=>[primaryKey({columns:[table.ownerId,table.bookId,table.cacheKey]})]);

export const readingSummaryBlocks=sqliteTable('reading_summary_blocks',{
  ownerId:text('owner_id').notNull(),bookId:text('book_id').notNull(),blockKey:text('block_key').notNull(),
  payloadJson:text('payload_json').notNull(),updatedAt:integer('updated_at').notNull(),
},table=>[primaryKey({columns:[table.ownerId,table.bookId,table.blockKey]})]);

export const readingFavorites=sqliteTable('reading_favorites',{
  ownerId:text('owner_id').notNull(),id:text('id').notNull(),bookId:text('book_id').notNull(),
  kind:text('kind').notNull(),bookTitle:text('book_title').notNull(),chapterTitle:text('chapter_title').notNull(),
  text:text('text').notNull(),meaning:text('meaning').notNull(),context:text('context').notNull(),
  anchorJson:text('anchor_json'),createdAt:integer('created_at').notNull(),detailsJson:text('details_json').notNull().default('{}'),
},table=>[primaryKey({columns:[table.ownerId,table.id]}),index('idx_reading_favorites_owner_created').on(table.ownerId,table.createdAt)]);

export const readingWordReviews = sqliteTable('reading_word_reviews', {
  ownerId: text('owner_id').notNull(), favoriteId: text('favorite_id').notNull(),
  version: integer('version').notNull(), stage: integer('stage').notNull(), intervalDays: integer('interval_days').notNull(),
  dueAt: integer('due_at').notNull(), lastReviewedAt: integer('last_reviewed_at').notNull(), lapses: integer('lapses').notNull(),
  lastEventId: text('last_event_id').notNull(), lastRating: text('last_rating').notNull(),
}, table => [primaryKey({columns: [table.ownerId, table.favoriteId]}),
  index('idx_word_reviews_owner_due').on(table.ownerId, table.dueAt),
  foreignKey({columns: [table.ownerId, table.favoriteId], foreignColumns: [readingFavorites.ownerId, readingFavorites.id]}).onDelete('cascade'),
]);

export const authUsers = sqliteTable('transight_auth_users', {
  id: text('id').primaryKey(), name: text('name').notNull(), email: text('email').notNull().unique(),
  username: text('username').unique(),
  emailVerified: integer('email_verified', {mode: 'boolean'}).notNull().default(false), image: text('image'),
  createdAt: integer('created_at', {mode: 'timestamp_ms'}).notNull(),
  updatedAt: integer('updated_at', {mode: 'timestamp_ms'}).notNull(),
});
export const authSessions = sqliteTable('transight_auth_sessions', {
  id: text('id').primaryKey(), token: text('token').notNull().unique(),
  expiresAt: integer('expires_at', {mode: 'timestamp_ms'}).notNull(),
  createdAt: integer('created_at', {mode: 'timestamp_ms'}).notNull(),
  updatedAt: integer('updated_at', {mode: 'timestamp_ms'}).notNull(),
  ipAddress: text('ip_address'), userAgent: text('user_agent'),
  userId: text('user_id').notNull().references(() => authUsers.id, {onDelete: 'cascade'}),
}, table => [index('idx_transight_sessions_user').on(table.userId)]);
export const authAccounts = sqliteTable('transight_auth_accounts', {
  id: text('id').primaryKey(), accountId: text('account_id').notNull(), providerId: text('provider_id').notNull(),
  userId: text('user_id').notNull().references(() => authUsers.id, {onDelete: 'cascade'}),
  accessToken: text('access_token'), refreshToken: text('refresh_token'), idToken: text('id_token'),
  accessTokenExpiresAt: integer('access_token_expires_at', {mode: 'timestamp_ms'}),
  refreshTokenExpiresAt: integer('refresh_token_expires_at', {mode: 'timestamp_ms'}),
  scope: text('scope'), password: text('password'),
  createdAt: integer('created_at', {mode: 'timestamp_ms'}).notNull(),
  updatedAt: integer('updated_at', {mode: 'timestamp_ms'}).notNull(),
}, table => [index('idx_transight_accounts_user').on(table.userId), uniqueIndex('idx_transight_accounts_provider').on(table.providerId, table.accountId)]);
export const authVerifications = sqliteTable('transight_auth_verifications', {
  id: text('id').primaryKey(), identifier: text('identifier').notNull(), value: text('value').notNull(),
  expiresAt: integer('expires_at', {mode: 'timestamp_ms'}).notNull(),
  createdAt: integer('created_at', {mode: 'timestamp_ms'}).notNull(),
  updatedAt: integer('updated_at', {mode: 'timestamp_ms'}).notNull(),
}, table => [index('idx_transight_verifications_identifier').on(table.identifier)]);
export const authRateLimits = sqliteTable('transight_auth_rate_limits', {
  id: text('id').primaryKey(), key: text('key').notNull().unique(),
  count: integer('count').notNull(), lastRequest: integer('last_request').notNull(),
});
export const authLegacyClaims = sqliteTable('transight_legacy_claims', {
  legacyOwnerId: text('legacy_owner_id').primaryKey(), targetOwnerId: text('target_owner_id').notNull(),
  claimedAt: integer('claimed_at').notNull(),
});

export const readingAIUsage = sqliteTable('reading_ai_usage', {
  id: text('id').primaryKey(), ownerId: text('owner_id').notNull(),
  day: text('day').notNull(), createdAt: integer('created_at').notNull(),
}, table => [index('idx_reading_ai_usage_day_owner').on(table.day, table.ownerId),
    index('idx_reading_ai_usage_owner_created').on(table.ownerId, table.createdAt)]);

export const readingTextObjects = sqliteTable('reading_text_objects', {
  ownerId: text('owner_id').notNull(), objectKey: text('object_key').notNull(),
  version: text('version').notNull(), byteLength: integer('byte_length').notNull(),
  partCount: integer('part_count').notNull(), updatedAt: integer('updated_at').notNull(),
}, table => [primaryKey({columns: [table.ownerId, table.objectKey]})]);
export const readingTextParts = sqliteTable('reading_text_parts', {
  ownerId: text('owner_id').notNull(), objectKey: text('object_key').notNull(),
  version: text('version').notNull(), partIndex: integer('part_index').notNull(), content: text('content').notNull(),
}, table => [primaryKey({columns: [table.ownerId, table.objectKey, table.version, table.partIndex]})]);

export const readingBookIndexes=sqliteTable('reading_book_indexes',{
  ownerId:text('owner_id').notNull(),bookId:text('book_id').notNull(),generation:text('generation').notNull(),status:text('status').notNull(),
  manifestJson:text('manifest_json').notNull(),byteLength:integer('byte_length').notNull(),updatedAt:integer('updated_at').notNull(),
},t=>[primaryKey({columns:[t.ownerId,t.bookId]})]);
export const readingBookChunks=sqliteTable('reading_book_chunks',{
  id:integer('id').primaryKey({autoIncrement:true}),ownerId:text('owner_id').notNull(),bookId:text('book_id').notNull(),ordinal:integer('ordinal').notNull(),
  chapterIndex:integer('chapter_index').notNull(),firstParagraph:integer('first_paragraph').notNull(),lastParagraph:integer('last_paragraph').notNull(),
  fingerprint:text('fingerprint').notNull(),payloadJson:text('payload_json').notNull(),searchText:text('search_text').notNull(),
},t=>[uniqueIndex('idx_reading_chunks_order').on(t.ownerId,t.bookId,t.ordinal),index('idx_reading_chunks_chapter').on(t.ownerId,t.bookId,t.chapterIndex)]);
export const readingPublicWorks=sqliteTable('reading_public_works',{
  workKey:text('work_key').primaryKey(),status:text('status').notNull(),payloadJson:text('payload_json').notNull(),
  leaseUntil:integer('lease_until').notNull().default(0),expiresAt:integer('expires_at').notNull(),updatedAt:integer('updated_at').notNull(),
});
export const readingAnalysisJobs=sqliteTable('reading_analysis_jobs',{
  id:text('id').primaryKey(),ownerId:text('owner_id').notNull(),bookId:text('book_id').notNull(),cacheKey:text('cache_key').notNull(),
  fingerprint:text('fingerprint').notNull(),requestJson:text('request_json').notNull(),status:text('status').notNull(),phase:text('phase').notNull(),
  cursor:integer('cursor').notNull().default(-1),completed:integer('completed').notNull().default(0),total:integer('total').notNull(),reused:integer('reused').notNull().default(0),
  stateJson:text('state_json').notNull().default('{}'),resultJson:text('result_json'),error:text('error'),attempts:integer('attempts').notNull().default(0),
  leaseToken:text('lease_token'),leaseUntil:integer('lease_until').notNull().default(0),nextAt:integer('next_at').notNull().default(0),updatedAt:integer('updated_at').notNull(),
},t=>[uniqueIndex('idx_reading_job_identity').on(t.ownerId,t.bookId,t.cacheKey),index('idx_reading_jobs_due').on(t.status,t.nextAt,t.leaseUntil)]);
export const readingJobNotes=sqliteTable('reading_job_notes',{
  jobId:text('job_id').notNull(),level:integer('level').notNull(),ordinal:integer('ordinal').notNull(),chapterIndex:integer('chapter_index').notNull(),
  payloadJson:text('payload_json').notNull(),cacheKey:text('cache_key').notNull(),
},t=>[primaryKey({columns:[t.jobId,t.level,t.ordinal]}),index('idx_reading_job_notes_chapter').on(t.jobId,t.chapterIndex,t.level,t.ordinal)]);
export const readingIndexJobs=sqliteTable('reading_index_jobs',{
  id:text('id').primaryKey(),ownerId:text('owner_id').notNull(),bookId:text('book_id').notNull(),generation:text('generation').notNull(),
  status:text('status').notNull().default('queued'),completed:integer('completed').notNull().default(0),total:integer('total').notNull().default(0),
  attempts:integer('attempts').notNull().default(0),error:text('error'),leaseToken:text('lease_token'),leaseUntil:integer('lease_until').notNull().default(0),
  nextAt:integer('next_at').notNull().default(0),updatedAt:integer('updated_at').notNull(),
},t=>[uniqueIndex('idx_reading_index_job_identity').on(t.ownerId,t.bookId),index('idx_reading_index_jobs_due').on(t.status,t.nextAt,t.leaseUntil)]);

// Only encrypted provider keys are persisted. Public account responses expose
// connection metadata; plaintext keys exist only during server-side calls.
export const readingAIConnections=sqliteTable('reading_ai_connections',{
  ownerId:text('owner_id').primaryKey(),endpoint:text('endpoint').notNull(),model:text('model').notNull(),
  encryptedKey:text('encrypted_key').notNull(),revision:text('revision').notNull(),updatedAt:integer('updated_at').notNull(),
  service:text('service').notNull().default('generic'),webSearch:integer('web_search').notNull().default(0),searchProtocol:text('search_protocol').notNull().default('none'),
  visionModel:text('vision_model'),
});
export const readingAIConnectionProfiles=sqliteTable('reading_ai_connection_profiles',{
  ownerId:text('owner_id').notNull(),service:text('service').notNull().default('generic'),
  endpoint:text('endpoint').notNull(),model:text('model').notNull(),encryptedKey:text('encrypted_key').notNull(),
  revision:text('revision').notNull(),updatedAt:integer('updated_at').notNull(),
  webSearch:integer('web_search').notNull().default(0),searchProtocol:text('search_protocol').notNull().default('none'),
  visionModel:text('vision_model'),
},t=>[primaryKey({columns:[t.ownerId,t.service]})]);

export const chineseReadingBooks=sqliteTable('chinese_reading_books',{
  ownerId:text('owner_id').notNull(),bookId:text('book_id').notNull(),contentRevision:text('content_revision').notNull(),
  stateJson:text('state_json').notNull(),version:integer('version').notNull().default(1),updatedAt:integer('updated_at').notNull(),
},table=>[primaryKey({columns:[table.ownerId,table.bookId]}),index('idx_chinese_reading_updated').on(table.ownerId,table.updatedAt)]);
export const chineseReadingPreferences=sqliteTable('chinese_reading_preferences',{
  ownerId:text('owner_id').primaryKey(),preferencesJson:text('preferences_json').notNull(),updatedAt:integer('updated_at').notNull(),
});
export const readingPreferences=sqliteTable('reading_preferences',{
  ownerId:text('owner_id').primaryKey(),preferencesJson:text('preferences_json').notNull(),revision:integer('revision').notNull().default(1),
  legacyAdopted:integer('legacy_adopted').notNull().default(0),updatedAt:integer('updated_at').notNull(),
});

// Small research records follow the authenticated account. Original PDF bytes
// remain outside these tables; every annotation has its own conflict version.
export const researchCloudPapers=sqliteTable('research_cloud_papers',{
  ownerId:text('owner_id').notNull(),paperId:text('paper_id').notNull(),metadataJson:text('metadata_json').notNull(),
  revision:integer('revision').notNull().default(1),deleted:integer('deleted').notNull().default(0),mutationToken:text('mutation_token'),
  totalBytes:integer('total_bytes').notNull().default(0),resetAt:integer('reset_at').notNull().default(0),
  createdAt:integer('created_at').notNull(),updatedAt:integer('updated_at').notNull(),
},table=>[primaryKey({columns:[table.ownerId,table.paperId]}),index('idx_research_cloud_owner_updated').on(table.ownerId,table.deleted,table.updatedAt)]);
export const researchCloudAnnotations=sqliteTable('research_cloud_annotations',{
  ownerId:text('owner_id').notNull(),paperId:text('paper_id').notNull(),kind:text('kind').notNull(),annotationId:text('annotation_id').notNull(),
  payloadJson:text('payload_json').notNull(),version:integer('version').notNull().default(1),deleted:integer('deleted').notNull().default(0),
  byteLength:integer('byte_length').notNull(),updatedAt:integer('updated_at').notNull(),
},table=>[primaryKey({columns:[table.ownerId,table.paperId,table.kind,table.annotationId]}),index('idx_research_cloud_annotations_paper').on(table.ownerId,table.paperId,table.deleted,table.kind)]);

export const researchPdfFiles=sqliteTable('research_pdf_files',{
 ownerId:text('owner_id').notNull(),paperId:text('paper_id').notNull(),generation:text('generation').notNull(),byteLength:integer('byte_length').notNull(),
 sha256:text('sha256').notNull(),parentResetAt:integer('parent_reset_at').notNull(),createdAt:integer('created_at').notNull(),
},table=>[primaryKey({columns:[table.ownerId,table.paperId]})]);
export const researchPdfUploads=sqliteTable('research_pdf_uploads',{
 ownerId:text('owner_id').notNull(),paperId:text('paper_id').notNull(),uploadId:text('upload_id').notNull(),byteLength:integer('byte_length').notNull(),
 parentResetAt:integer('parent_reset_at').notNull(),createdAt:integer('created_at').notNull(),expiresAt:integer('expires_at').notNull(),
},table=>[primaryKey({columns:[table.ownerId,table.paperId]}),index('idx_research_pdf_upload_expiry').on(table.expiresAt)]);
export const researchPdfChunks=sqliteTable('research_pdf_chunks',{
 ownerId:text('owner_id').notNull(),paperId:text('paper_id').notNull(),generation:text('generation').notNull(),partIndex:integer('part_index').notNull(),
 byteLength:integer('byte_length').notNull(),sha256:text('sha256').notNull(),dataBase64:text('data_base64').notNull(),
},table=>[primaryKey({columns:[table.ownerId,table.paperId,table.generation,table.partIndex]})]);

// Billing values are integers: wallet micro-CNY; provider cost nano-CNY.
export const billingWallets=sqliteTable('billing_wallets',{
 ownerId:text('owner_id').primaryKey().references(()=>authUsers.id),balance:integer('balance').notNull().default(0),reserved:integer('reserved').notNull().default(0),updatedAt:integer('updated_at').notNull(),
});
export const skinPurchases = sqliteTable('transight_skin_purchases', {
  ownerId: text('owner_id').notNull().references(() => authUsers.id),
  skinId: text('skin_id').notNull(),
  amount: integer('amount').notNull(),
  purchasedAt: integer('purchased_at').notNull(),
}, table => [primaryKey({columns: [table.ownerId, table.skinId]})]);
export const billingReservations=sqliteTable('billing_reservations',{
 id:text('id').primaryKey(),ownerId:text('owner_id').notNull().references(()=>billingWallets.ownerId),requestId:text('request_id').notNull(),model:text('model').notNull(),priceJson:text('price_json').notNull(),reservedAmount:integer('reserved_amount').notNull(),status:text('status').notNull(),usageJson:text('usage_json'),responseId:text('response_id'),actualCost:integer('actual_cost'),chargedAmount:integer('charged_amount'),reason:text('reason'),createdAt:integer('created_at').notNull(),updatedAt:integer('updated_at').notNull(),
},t=>[uniqueIndex('billing_reservation_request').on(t.ownerId,t.requestId),index('billing_usage_owner_created').on(t.ownerId,t.createdAt)]);
export const billingLedger=sqliteTable('billing_ledger',{
 id:text('id').primaryKey(),ownerId:text('owner_id').notNull().references(()=>billingWallets.ownerId),idempotencyKey:text('idempotency_key').notNull().unique(),amount:integer('amount').notNull(),kind:text('kind').notNull(),referenceId:text('reference_id').notNull(),actorId:text('actor_id'),reason:text('reason').notNull(),createdAt:integer('created_at').notNull(),
});
export const billingTopups=sqliteTable('billing_topups',{
 id:text('id').primaryKey(),ownerId:text('owner_id').notNull().references(()=>billingWallets.ownerId),idempotencyKey:text('idempotency_key').notNull(),amount:integer('amount').notNull(),feePolicyVersion:text('fee_policy_version').notNull().default('legacy-no-fee'),feeBasisPoints:integer('fee_basis_points').notNull().default(0),feeAmount:integer('fee_amount').notNull().default(0),netAmount:integer('net_amount').notNull().default(0),status:text('status').notNull(),paymentReference:text('payment_reference').unique(),reason:text('reason'),confirmedBy:text('confirmed_by'),createdAt:integer('created_at').notNull(),updatedAt:integer('updated_at').notNull(),
},t=>[uniqueIndex('billing_topup_request').on(t.ownerId,t.idempotencyKey)]);
export const billingAdminRoles=sqliteTable('billing_admin_roles',{
 userId:text('user_id').primaryKey().references(()=>authUsers.id),grantedAt:integer('granted_at').notNull(),grantedBy:text('granted_by').notNull(),
});
export const billingAudit=sqliteTable('billing_audit',{
 id:text('id').primaryKey(),actorId:text('actor_id').notNull(),targetId:text('target_id').notNull(),action:text('action').notNull(),reason:text('reason').notNull(),detailsJson:text('details_json').notNull(),createdAt:integer('created_at').notNull(),
});
export const billingReconciliations=sqliteTable('billing_reconciliations',{
 id:text('id').primaryKey(),reservationId:text('reservation_id').notNull(),actorId:text('actor_id').notNull(),action:text('action').notNull(),
 payload:text('payload').notNull(),evidence:text('evidence').notNull(),reason:text('reason').notNull(),usageJson:text('usage_json'),responseId:text('response_id'),
 actualCost:integer('actual_cost'),chargedAmount:integer('charged_amount'),createdAt:integer('created_at').notNull(),
});
