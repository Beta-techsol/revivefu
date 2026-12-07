"use client"

import { useState } from "react"
import { Eye, History, Loader2, RotateCcw } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { OptimizationHistoryRecord } from "@/lib/seo/types"

interface HistoryRestorePanelProps {
  history: OptimizationHistoryRecord[]
  restoringId: string | null
  onRestore: (historyId: string) => Promise<void>
}

export default function HistoryRestorePanel({ history, restoringId, onRestore }: HistoryRestorePanelProps) {
  const [selected, setSelected] = useState<OptimizationHistoryRecord | null>(null)
  const [confirmRestoreId, setConfirmRestoreId] = useState<string | null>(null)

  const handleConfirmRestore = async (id: string) => {
    await onRestore(id)
    setConfirmRestoreId(null)
    setSelected(null)
  }

  return (
    <div className="space-y-4">
      <Card className="border-gray-200 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-montserrat flex items-center gap-2">
            <History className="w-4 h-4 text-[#C53D39]" />
            Product SEO Optimization History &amp; Rollback
          </CardTitle>
          <CardDescription>
            Every approved optimization stores full before/after snapshots so you can inspect changes or restore prior SEO fields without touching slugs or URLs.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {history.length === 0 ? (
            <div className="py-10 text-center text-sm text-gray-500">
              No optimization history records yet. Run and approve an optimization to build the audit trail.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date (PKT)</TableHead>
                    <TableHead>Product</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Score Delta</TableHead>
                    <TableHead>Model / Admin</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {history.map((item) => {
                    const delta = item.scoreAfter - item.scoreBefore
                    return (
                      <TableRow key={item.id}>
                        <TableCell className="text-xs text-gray-600 whitespace-nowrap tabular-nums">
                          {new Date(item.createdAt).toLocaleString("en-PK", {
                            timeZone: "Asia/Karachi",
                            dateStyle: "short",
                            timeStyle: "short",
                          })}
                        </TableCell>
                        <TableCell>
                          <div className="font-medium text-sm text-gray-900">{item.productName || "Product"}</div>
                          <div className="text-xs text-gray-500">/product/{item.productSlug}</div>
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant="outline"
                            className={
                              item.approvalStatus === "approved"
                                ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                                : item.approvalStatus === "restored"
                                  ? "bg-blue-50 text-blue-800 border-blue-200"
                                  : "bg-gray-100 text-gray-700 border-gray-200"
                            }
                          >
                            {item.approvalStatus}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right tabular-nums text-xs">
                          <span className="text-gray-500">{item.scoreBefore}</span> →{" "}
                          <span className="font-semibold text-gray-900">{item.scoreAfter}</span>{" "}
                          <span className={delta >= 0 ? "text-emerald-700" : "text-amber-700"}>
                            ({delta >= 0 ? `+${delta}` : delta})
                          </span>
                        </TableCell>
                        <TableCell className="text-xs text-gray-600">
                          <div>{item.aiModel}</div>
                          <div className="text-gray-400">{item.adminEmail || "admin"}</div>
                        </TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <Button variant="outline" size="sm" onClick={() => setSelected(item)} className="h-7 text-xs">
                              <Eye className="w-3.5 h-3.5 mr-1" />
                              Diff
                            </Button>
                            {item.approvalStatus === "approved" && (
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={restoringId === item.id}
                                onClick={() => setConfirmRestoreId(item.id)}
                                className="h-7 text-xs text-amber-800 border-amber-200 hover:bg-amber-50"
                              >
                                {restoringId === item.id ? (
                                  <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
                                ) : (
                                  <RotateCcw className="w-3.5 h-3.5 mr-1" />
                                )}
                                Restore Previous SEO
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Diff Inspector Modal */}
      <Dialog open={Boolean(selected)} onOpenChange={(open) => !open && setSelected(null)}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{selected?.productName} — SEO Snapshot Comparison</DialogTitle>
            <DialogDescription>
              Status: {selected?.approvalStatus} · Score {selected?.scoreBefore} → {selected?.scoreAfter}/100
            </DialogDescription>
          </DialogHeader>
          {selected && (
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="border border-gray-200 rounded-md p-3 bg-gray-50 space-y-2">
                  <p className="font-semibold uppercase tracking-wider text-gray-500">Previous Values</p>
                  <p>
                    <strong>SEO Title:</strong> {selected.previousFields?.seoTitle || "(none)"}
                  </p>
                  <p>
                    <strong>Meta Description:</strong> {selected.previousFields?.metaDescription || "(none)"}
                  </p>
                  <p>
                    <strong>Focus Keyword:</strong> {selected.previousFields?.focusKeyword || "(none)"}
                  </p>
                  <p>
                    <strong>Short Description:</strong> {selected.previousFields?.shortDescription || "(none)"}
                  </p>
                </div>
                <div className="border border-emerald-200 rounded-md p-3 bg-emerald-50/40 space-y-2">
                  <p className="font-semibold uppercase tracking-wider text-emerald-700">New Values</p>
                  <p>
                    <strong>SEO Title:</strong> {selected.newFields?.seoTitle || "(none)"}
                  </p>
                  <p>
                    <strong>Meta Description:</strong> {selected.newFields?.metaDescription || "(none)"}
                  </p>
                  <p>
                    <strong>Focus Keyword:</strong>{" "}
                    {selected.newFields?.focusKeyword || selected.generatedKeywords?.focusKeyword || "(none)"}
                  </p>
                  <p>
                    <strong>Short Description:</strong> {selected.newFields?.shortDescription || "(none)"}
                  </p>
                </div>
              </div>
              {selected.notes && (
                <p className="text-gray-600 bg-gray-50 border border-gray-200 rounded p-2.5">
                  <strong>Notes:</strong> {selected.notes}
                </p>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setSelected(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Restore Confirmation Dialog */}
      <Dialog open={Boolean(confirmRestoreId)} onOpenChange={(open) => !open && setConfirmRestoreId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Restore Previous SEO Metadata?</DialogTitle>
            <DialogDescription>
              This reverts the product&apos;s SEO title, meta description, keywords, short description, description, ALT texts, and FAQs back to the snapshot taken right before this optimization. Product slug, price, and images remain untouched.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmRestoreId(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => confirmRestoreId && handleConfirmRestore(confirmRestoreId)}
              disabled={restoringId !== null}
              className="bg-[#C53D39] hover:bg-[#b0322e] text-white"
            >
              {restoringId ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
              Confirm Restore
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
