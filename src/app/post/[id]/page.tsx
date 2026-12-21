import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { getCommentsPage, getPostById } from "@/lib/post";
import { cache } from "react";

import Link from "next/link";
import LikeButton from "@/components/LikeButton";
import RepostButton from "@/components/RepostButton";
import PinButton from "@/components/PinButton";
import PostComments, { CommentProps } from "@/components/PostComments";
import Avatar from "@/components/Avatar";
import PostMoreMenu from "@/components/PostMoreMenu";
import PostImages from "@/components/PostImages";
import { Metadata } from "next";
import { Eye } from "lucide-react";
import ViewTracker from "@/components/ViewTracker";
import PostAttachments from "@/components/PostAttachments";
import MobileArticleCatalog from "@/components/MobileArticleCatalog";
import CatalogSidebar from "@/components/CatalogSidebar";
import PostTocLayout, { PostTocReopenButton } from "@/components/PostTocLayout";
import PostContentRenderer from "@/components/PostContentRenderer";
import VideoPostDetail from "@/components/VideoPostDetail";
import { extractMarkdownHeadings } from "@/lib/markdown";
import { markdownHeadingsToCatalogItems } from "@/lib/catalog";
import { extractRichTextHeadings, getRichTextPlainText, parseRichTextDocument } from "@/lib/rich-text/content";
import PostEditHistory from "@/components/PostEditHistory";
import AdminBadge from "@/components/AdminBadge";
import { canUser } from "@/lib/authz-client";
import { PERMISSIONS } from "@/lib/permissions";
import type { PostStyleConfig } from "@/types/post-style";
import type { JSONContent } from "@tiptap/core";

interface AuthorProps {
  id: string;
  name: string | null;
  avatar: string | null;
  isAdmin: boolean;
}

interface PostDetailProps {
  id: string;
  title: string | null;
  content: string;
  contentJson?: JSONContent | null;
  contentFormat?: "RICH_TEXT" | "PLAIN_TEXT";
  styleConfig?: PostStyleConfig | null;
  styleCss?: string | null;
  postType: "TEXT" | "VIDEO";
  visibility: "PUBLIC" | "UNLISTED";
  isAnnouncement?: boolean;
  author: AuthorProps;
  createdAt: Date;
  editHistory: Array<{
    id: string;
    editorName: string;
    createdAt: Date;
  }>;
  viewCount: number;
  pinned?: boolean;
  pinnedAt?: Date | null;
  likes: { userId: string }[];
  reposts: { userId: string }[];
  comments: CommentProps[];
  images: { url: string }[];
  attachments: Array<{
    id: string;
    url: string;
    fileName: string;
    fileSize: number;
    mimeType: string;
    downloadCount: number;
  }>;
  topic?: { id: string; name: string } | null;
  video: {
    id: string;
    status: "INIT" | "UPLOADING" | "UPLOADED" | "PROCESSING" | "READY" | "FAILED" | "DELETED";
    hlsMasterUrl: string | null;
    coverUrl: string | null;
    durationSec: number | null;
    width: number | null;
    height: number | null;
  } | null;
}

const getPostByIdCached = cache(
  async (id: string): Promise<PostDetailProps | null> =>
    (await getPostById(id)) as unknown as PostDetailProps | null
);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const post = await getPostByIdCached(id);

  if (!post) {
    return {
      title: "帖子未找到",
    };
  }

  const title = post.title
    ? `${post.title} - ${post.author.name || "匿名用户"}`
    : `${post.author.name || "匿名用户"} 的帖子`;
  const descriptionText = post.contentFormat === "RICH_TEXT"
    ? getRichTextPlainText(parseRichTextDocument(post.contentJson))
    : post.content;
  const description =
    descriptionText.slice(0, 150) + (descriptionText.length > 150 ? "..." : "");
  const images = post.images.map((img) => img.url);
  if (post.postType === "VIDEO" && post.video?.coverUrl) {
    images.unshift(post.video.coverUrl);
  }

  return {
    title,
    description,
    robots: post.visibility === "UNLISTED" ? { index: false, follow: false } : undefined,
    openGraph: {
      title,
      description,
      type: "article",
      publishedTime: new Date(post.createdAt).toISOString(),
      authors: [post.author.name || "匿名用户"],
      images: images.length > 0 ? images : undefined,
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: images.length > 0 ? images : undefined,
    },
  };
}

export default async function PostDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = (await getServerSession(authOptions)) as {
    user?: { id?: string; role?: string; permissions?: string[] };
  } | null;
  const postId = id;
  const post = await getPostByIdCached(postId);

  if (!post) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <h1 className="text-2xl font-bold text-gray-900">帖子未找到</h1>
      </div>
    );
  }

  const commentsPage = await getCommentsPage({
    postId,
    viewerId: session?.user?.id,
  });
  const postWithComments = {
    ...post,
    comments: commentsPage.items,
    commentCount: commentsPage.total,
    commentsNextCursor: commentsPage.nextCursor,
    commentsHasMore: commentsPage.hasMore,
  };

  const isVideoPost = post.postType === "VIDEO";
  // 作者需要 post.edit.own，其他人需要 post.edit.any。
  // 这里只决定是否渲染编辑入口；真正的授权在 /api/post 再判一次。
  const canEditPost = Boolean(
    session?.user?.id
      && (session.user.id === post.author.id
        ? canUser(session.user, PERMISSIONS.POST_EDIT_OWN)
        : canUser(session.user, PERMISSIONS.POST_EDIT_ANY)),
  );
  const editablePost = {
    id: post.id,
    title: post.title,
    content: post.content,
    contentJson: post.contentJson,
    contentFormat: post.contentFormat,
    postType: post.postType,
    visibility: post.visibility,
    isAnnouncement: post.isAnnouncement,
    styleConfig: post.styleConfig,
    styleCss: post.styleCss,
    images: post.images,
    attachments: post.attachments,
  };
  const previewImages = post.images.map((img) => img.url);
  if (isVideoPost && post.video?.coverUrl) {
    previewImages.unshift(post.video.coverUrl);
  }

  const richHeadings = isVideoPost
    ? []
    : extractRichTextHeadings(parseRichTextDocument(post.contentJson));
  const markdownHeadings = isVideoPost || richHeadings.length > 0
    ? []
    : extractMarkdownHeadings(post.content);
  const showToc = !isVideoPost && (richHeadings.length > 0 || markdownHeadings.length > 0);
  const catalogItems = richHeadings.length > 0
    ? markdownHeadingsToCatalogItems(richHeadings)
    : markdownHeadingsToCatalogItems(markdownHeadings);
  const descriptionText = post.contentFormat === "RICH_TEXT"
    ? getRichTextPlainText(parseRichTextDocument(post.contentJson))
    : post.content;

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "SocialMediaPosting",
    headline: `${post.author.name || "匿名用户"} 的帖子`,
    datePublished: new Date(post.createdAt).toISOString(),
    author: {
      "@type": "Person",
      name: post.author.name || "匿名用户",
      url: `/user/${post.author.id}`,
    },
    articleBody: descriptionText,
    image: previewImages,
    interactionStatistic: [
      {
        "@type": "InteractionCounter",
        interactionType: "https://schema.org/LikeAction",
        userInteractionCount: post.likes.length,
      },
      {
        "@type": "InteractionCounter",
        interactionType: "https://schema.org/CommentAction",
        userInteractionCount: commentsPage.total,
      },
    ],
    hasPart: post.attachments.map((att) => ({
      "@type": "MediaObject",
      name: att.fileName,
      contentUrl: att.url,
      fileSize: att.fileSize,
      encodingFormat: att.mimeType,
    })),
  };

  if (isVideoPost) {
    return (
      <div className="min-h-screen bg-gray-50 pb-16 sm:pb-0">
        <ViewTracker postId={post.id} />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
        <div className="max-w-4xl mx-auto sm:px-6 lg:px-8 py-6 px-0">
        <VideoPostDetail post={postWithComments} sessionUser={session?.user} />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 pb-16 sm:pb-0">
      {/* 阅读量追踪组件 - 使用 Cookie 防刷机制 */}
      <ViewTracker postId={post.id} />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      {showToc && <MobileArticleCatalog items={catalogItems} />}

      <PostTocLayout
        enabled={showToc}
        toc={
          <CatalogSidebar
            items={catalogItems}
            attachments={post.attachments}
            postId={post.id}
            authorId={post.author.id}
          />
        }
      >
        <div className="post-detail-content-frame">
            {/* Post Content */}
            <div className="bg-white shadow-sm sm:rounded-lg mb-6 border-b sm:border-0 border-gray-200">
              <div className="p-4 sm:p-6" data-style-scope={`post-${post.id}`}>
                {post.title && (
                  <div className="mb-4">
                    <h1 className="editor-style-title break-words text-2xl font-bold text-gray-900">
                      {post.title}
                    </h1>
                  </div>
                )}
                <div className="flex items-center justify-between">
                  <div className="flex items-center">
                    <Avatar
                      src={post.author.avatar}
                      name={post.author.name}
                      size="md"
                    />
                    <div className="ml-4">
                      <Link
                        href={`/user/${post.author.id}`}
                        className="text-sm font-bold text-gray-900 hover:underline"
                      >
                        {post.author.name || "匿名用户"}
                      </Link>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500">
                        {post.author.isAdmin && <AdminBadge size="sm" />}
                        <PostEditHistory
                          createdAt={post.createdAt}
                          history={post.editHistory}
                          dateStyle="cn"
                        />
                        {post.topic && (
                          <Link
                            href={`/topic/${post.topic.id}`}
                            className="text-blue-600 bg-blue-50 px-2 py-0.5 rounded-full hover:bg-blue-100 transition-colors"
                          >
                            #{post.topic.name}
                          </Link>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="post-detail-header-actions">
                    <PostMoreMenu post={editablePost} canEdit={canEditPost} />
                    <PostTocReopenButton />
                  </div>
                </div>


                <div className="mt-4">
                  <PostContentRenderer
                    postId={post.id}
                    title={null}
                    content={post.content}
                    contentJson={post.contentJson}
                    contentFormat={post.contentFormat}
                    styleConfig={post.styleConfig ?? null}
                    styleCss={post.styleCss ?? null}
                    withHeadingIds={true}
                    enableImagePreview={true}
                  />
                  {post.images && post.images.length > 0 && (
                    <PostImages
                      images={post.images.map((img) => img.url)}
                      isDetail={true}
                    />
                  )}
                  {post.attachments && post.attachments.length > 0 && (
                    <div className={showToc ? "lg:hidden" : undefined}>
                      <PostAttachments
                        attachments={post.attachments}
                        postId={post.id}
                        authorId={post.author.id}
                      />
                    </div>
                  )}
                </div>
                <div className="mt-4 flex items-center justify-between pt-4 border-t border-gray-100">
                  <div className="flex items-center space-x-8">
                    <div className="flex items-center space-x-1 text-gray-500 p-2">
                      <Eye className="w-5 h-5" />
                      <span className="text-sm font-medium">
                        {post.viewCount}
                      </span>
                    </div>
                    <LikeButton
                      targetType="post"
                      targetId={post.id}
                      initialLikesCount={post.likes.length}
                      initialLikedByUser={
                        session?.user?.id
                          ? post.likes.some(
                              (like) => like.userId === (session.user?.id ?? "")
                            )
                          : false
                      }
                    />
                    <RepostButton
                      postId={post.id}
                      title={post.title}
                      authorName={post.author.name}
                      content={descriptionText}
                      createdAt={post.createdAt}
                    />
                    {/* 置顶按钮 - 需要 post.pin 权限 */}
                    {canUser(session?.user, PERMISSIONS.POST_PIN) && (
                      <PinButton postId={post.id} isPinned={post.pinned || false} />
                    )}
                  </div>
                  {post.visibility === "UNLISTED" && (
                    <div className="text-gray-400" aria-label="Unlisted post">
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        width="20"
                        height="20"
                        viewBox="0 0 24 24"
                        fill="none"
                        aria-hidden="true"
                      >
                        <path d="M0 0h24v24H0z" fill="none" />
                        <path
                          fill="currentColor"
                          d="M6 22q-.825 0-1.412-.587T4 20V10q0-.825.588-1.412T6 8h1V6q0-2.075 1.463-3.537T12 1t3.538 1.463T17 6v2h1q.825 0 1.413.588T20 10v10q0 .825-.587 1.413T18 22zm0-2h12V10H6zm7.413-3.588Q14 15.826 14 15t-.587-1.412T12 13t-1.412.588T10 15t.588 1.413T12 17t1.413-.587M9 8h6V6q0-1.25-.875-2.125T12 3t-2.125.875T9 6zM6 20V10z"
                        />
                      </svg>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Comments Section */}
            <PostComments
              comments={commentsPage.items}
              postId={post.id}
              postAuthorId={post.author.id}
              nextCursor={commentsPage.nextCursor}
              hasMore={commentsPage.hasMore}
              total={commentsPage.total}
            />
        </div>
      </PostTocLayout>
    </div>
  );
}

