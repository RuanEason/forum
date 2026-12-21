import { NextRequest, NextResponse } from "next/server";
import { buildPublishPayload } from "@/lib/draft";
import { rewardActionExperience } from "@/lib/experience";
import { requirePostingSessionUser } from "@/app/api/app/_shared/auth";
import { PERMISSIONS } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated";
import { canSetAnnouncement } from "@/lib/content-authz";

export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requirePostingSessionUser(PERMISSIONS.POST_CREATE);
    if (!auth.ok) {
      return auth.response;
    }
    const user = auth.user;

    const { id } = await context.params;
    if (!id) {
      return NextResponse.json({ error: "Draft id is required" }, { status: 400 });
    }

    const payload = await buildPublishPayload(user.id, id);

    if (payload.isAnnouncement && !canSetAnnouncement(user)) {
      return NextResponse.json(
        { error: "Only administrators can manage forum announcements" },
        { status: 403 },
      );
    }
    if (payload.isAnnouncement && payload.postType !== "TEXT") {
      return NextResponse.json({ error: "Only text posts can be announcements" }, { status: 400 });
    }
    if (payload.isAnnouncement && payload.visibility !== "PUBLIC") {
      return NextResponse.json({ error: "Announcements must be public" }, { status: 400 });
    }

    const createdPostId = await prisma.$transaction(async (tx) => {
      if (payload.postType === "VIDEO") {
        if (!payload.videoAssetId) {
          throw new Error("videoAssetId is required");
        }

        const videoAsset = await tx.videoAsset.findUnique({
          where: { id: payload.videoAssetId },
          select: {
            id: true,
            ownerId: true,
            status: true,
            post: {
              select: {
                id: true,
              },
            },
          },
        });

        if (!videoAsset || videoAsset.ownerId !== user.id) {
          throw new Error("Video asset not found");
        }
        if (videoAsset.status !== "READY") {
          throw new Error("Video is still processing");
        }
        if (videoAsset.post?.id) {
          throw new Error("Video asset has already been bound to a post");
        }

        if (payload.videoCoverUrl) {
          await tx.videoAsset.update({
            where: { id: videoAsset.id },
            data: {
              coverUrl: payload.videoCoverUrl,
            },
          });
        }
      }

      const post = await tx.post.create({
        data: {
          title: payload.title,
          content: payload.content,
          contentJson: payload.contentJson === null
            ? Prisma.JsonNull
            : payload.contentJson as Prisma.InputJsonValue,
          contentFormat: payload.contentFormat,
          styleConfig: payload.styleConfig === null
            ? Prisma.JsonNull
            : (payload.styleConfig as Prisma.InputJsonValue),
          styleCss: payload.styleCss,
          authorId: user.id,
          postType: payload.postType,
          visibility: payload.visibility,
          isAnnouncement: payload.isAnnouncement,
          announcementAt: payload.isAnnouncement ? new Date() : null,
          videoId: payload.videoAssetId,
          topicId: payload.topicId,
          images: {
            create: payload.imageUrls.map((url) => ({ url })),
          },
          attachments: {
            create: payload.attachments.map((attachment) => ({
              url: attachment.url,
              fileName: attachment.fileName,
              fileSize: attachment.fileSize,
              mimeType: attachment.mimeType,
            })),
          },
        },
        select: {
          id: true,
        },
      });

      const deleted = await tx.postDraft.deleteMany({
        where: {
          id,
          authorId: user.id,
          publishedPostId: null,
        },
      });

      if (deleted.count === 0) {
        throw new Error("Draft remove after publish failed");
      }

      return post.id;
    });

    try {
      await rewardActionExperience(user.id, "post");
    } catch (error) {
      console.error("Failed to reward post experience:", error);
    }

    return NextResponse.json({
      ok: true,
      post: {
        id: createdPostId,
      },
    });
  } catch (error) {
    if (error instanceof Error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error("Publish draft error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
