package com.getinfinitary.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * INA-29, part tree-desktop (the captain: "a proper hierarchical task view"): a parent's record on the phone draws the
 * Mac's parts tree (`treeLayout`, src/renderer/src/cards/RecordTree.tsx, docs/task-record.md "The parts tree") from the
 * `tree` of its detail (`taskTreeSchema`). The iPhone's `PhoneRecordTreeTests`.
 */
class PhoneRecordTreeTest {
    @Before fun words() = EnglishWords.use()

    private fun node(id: String, parent: String, status: String, group: String?, parts: Int = 0, reason: String? = null) = mapOf(
        "id" to id, "parentId" to parent, "key" to "INA-${id.removePrefix("t-")}", "title" to "Part $id", "status" to status,
        "closedReason" to reason, "group" to group, "mark" to when (status) { "done" -> "done"; "dropped" -> "dropped"; else -> "working" },
        "word" to status, "parts" to parts,
    )

    private fun tree(nodes: List<Map<String, Any?>>, choices: List<Map<String, Any?>> = emptyList()): PhoneTask.Tree =
        PhoneTask.Tree.read(json(mapOf("nodes" to nodes, "choices" to choices)))

    private val parts = tree(listOf(
        node("t-2", "t-1", "active", "working", parts = 1),
        node("t-3", "t-2", "open", "queued"),
        node("t-4", "t-1", "open", "backlog"),
        node("t-5", "t-1", "done", "landed", reason = "finished"),
        node("t-6", "t-1", "dropped", null, reason = "dropped"),
        node("t-7", "t-1", "dropped", null, reason = "superseded"),
    ))

    @Test fun partsGroupNowLaterAndDone() {
        val layout = PhoneRecordTree("t-1", parts)
        assertEquals(listOf(PhoneRecordTree.Section.now, PhoneRecordTree.Section.later, PhoneRecordTree.Section.done), layout.sections)
        assertEquals(listOf("INA-2", "INA-3"), layout.lines(PhoneRecordTree.Section.now).map { it.node!!.key })
        assertEquals(listOf("INA-4"), layout.lines(PhoneRecordTree.Section.later).map { it.node!!.key })
    }

    @Test fun aPartOpensOntoItsPartsAtItsDepth() {
        val now = PhoneRecordTree("t-1", parts).lines(PhoneRecordTree.Section.now)
        assertEquals(listOf(1, 2), now.map { it.depth })
        assertTrue(now[0].hasParts)
        val closed = PhoneRecordTree("t-1", parts).lines(PhoneRecordTree.Section.now, mapOf("t-2" to false))
        assertEquals("pressed shut, its part is hidden", listOf("INA-2"), closed.map { it.node!!.key })
    }

    @Test fun droppedPartsFoldIntoOneStoppedRowAtTheEndOfDone() {
        val layout = PhoneRecordTree("t-1", parts)
        val done = layout.lines(PhoneRecordTree.Section.done)
        assertEquals(listOf("INA-5", null), done.map { it.node?.key })
        assertEquals(2, done.last().stopped)
        val opened = layout.lines(PhoneRecordTree.Section.done, mapOf(PhoneRecordTree.STOPPED to true))
        assertEquals(listOf("INA-5", null, "INA-6", "INA-7"), opened.map { it.node?.key })
        assertEquals(listOf(1, 1, 2, 2), opened.map { it.depth })
    }

    @Test fun aClosedPartWithOpenWorkUnderItStaysInNowAndOpen() {
        val layout = PhoneRecordTree("t-1", tree(listOf(
            node("t-2", "t-1", "done", "landed", parts = 1, reason = "finished"),
            node("t-3", "t-2", "open", "queued"),
        )))
        assertEquals(listOf(PhoneRecordTree.Section.now), layout.sections)
        assertTrue(layout.openByDefault("t-2"))
        assertEquals(listOf("INA-2", "INA-3"), layout.lines(PhoneRecordTree.Section.now).map { it.node!!.key })
    }

    @Test fun aClosedPartStartsShutAndAnOpenOneStartsOpen() {
        val layout = PhoneRecordTree("t-1", tree(listOf(
            node("t-2", "t-1", "done", "landed", parts = 1, reason = "finished"),
            node("t-3", "t-2", "done", "landed", reason = "finished"),
            node("t-4", "t-1", "active", "working", parts = 1),
            node("t-5", "t-4", "done", "landed", reason = "finished"),
        )))
        assertFalse(layout.openByDefault("t-2"))
        assertTrue(layout.openByDefault("t-4"))
        assertEquals(listOf("INA-2"), layout.lines(PhoneRecordTree.Section.done).map { it.node!!.key })
    }

    @Test fun decisionsListEachChoiceUnderItsTaskOldestFirst() {
        val layout = PhoneRecordTree("t-1", tree(
            listOf(node("t-2", "t-1", "open", "queued")),
            listOf(
                mapOf("taskId" to "t-2", "cardId" to "c-2", "cardTitle" to "Pick a format", "chosen" to "Markdown",
                    "answers" to listOf(mapOf("question" to "Format", "labels" to listOf("Markdown", "Plain"))), "at" to 20),
                mapOf("taskId" to "t-1", "cardId" to "c-1", "cardTitle" to "Plan", "chosen" to "Approve", "answers" to emptyList<Any>(), "at" to 10),
            ),
        ))
        assertEquals(listOf(null, "INA-2"), layout.decisions.map { it.key })
        assertEquals(listOf("Chose Approve"), layout.decisions[0].lines)
        assertEquals(listOf("Chose Markdown", "Format: Markdown, Plain"), layout.decisions[1].lines)
    }

    @Test fun aRecordFromBeforeTheTreeCarriesNone() {
        val row = mapOf(
            "id" to "t-1", "key" to "INA-1", "projectId" to "p", "parentId" to null, "kind" to "work", "title" to "Parent",
            "status" to "open", "createdAt" to 1_793_000_000_000, "blockedBy" to emptyList<Any>(), "children" to mapOf("total" to 2, "closed" to 1),
        )
        assertNull(PhoneTask.read(json(row)).tree)
        assertEquals(emptyList<PhoneTask.Tree.Node>(), PhoneTask.read(json(row + ("tree" to mapOf("nodes" to emptyList<Any>(), "choices" to emptyList<Any>())))).tree!!.nodes)
    }
}
