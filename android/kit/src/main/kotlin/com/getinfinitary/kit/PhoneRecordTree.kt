package com.getinfinitary.kit

/**
 * A parent's parts tree as the desktop's record draws it (`treeLayout`, src/renderer/src/cards/RecordTree.tsx; docs/task-record.md,
 * "The parts tree"): the record's direct parts grouped Now, Later and Done, each opening onto its own parts at any depth.
 * Closed work goes in Done unless open work sits under it, which keeps it in Now; work that waits for Start goes in Later;
 * dropped parts fold into one Stopped row at the end of Done. A part is open by default while it or work under it is open.
 */
class PhoneRecordTree(rootId: String, private val tree: PhoneTask.Tree) {
    enum class Section { now, later, done }

    /** One drawn line: a part at its depth (1 for a direct part), or the Stopped fold (`node` null) holding the dropped ones. */
    data class Line(val id: String, val depth: Int, val node: PhoneTask.Tree.Node?, val stopped: Int = 0, val hasParts: Boolean)

    private val byParent = tree.nodes.groupBy { it.parentId }
    private val nodeById = tree.nodes.associateBy { it.id }
    private val openUnder: Set<String>
    private val tops: Map<Section, List<PhoneTask.Tree.Node>>
    private val stopped: List<PhoneTask.Tree.Node>

    init {
        val under = mutableSetOf<String>()
        for (node in tree.nodes) {
            if (closed(node)) continue
            val seen = mutableSetOf(node.id)
            var up = nodeById[node.parentId]
            while (up != null && seen.add(up.id)) { under += up.id; up = nodeById[up.parentId] }
        }
        openUnder = under
        val placed = Section.entries.associateWith { mutableListOf<PhoneTask.Tree.Node>() }
        val dropped = mutableListOf<PhoneTask.Tree.Node>()
        for (node in byParent[rootId].orEmpty()) {
            val section = sectionOf(node)
            if (section == Section.done && node.status == "dropped") dropped += node else placed.getValue(section) += node
        }
        tops = placed
        stopped = dropped
    }

    private fun closed(node: PhoneTask.Tree.Node) = node.status == "done" || node.status == "dropped"

    private fun sectionOf(node: PhoneTask.Tree.Node): Section = when {
        closed(node) -> if (node.id in openUnder) Section.now else Section.done
        node.group == "backlog" -> Section.later
        else -> Section.now
    }

    /** The sections that have parts, in the order they draw. */
    val sections: List<Section>
        get() = Section.entries.filter { tops.getValue(it).isNotEmpty() || (it == Section.done && stopped.isNotEmpty()) }

    /** Whether a part's parts show before the person presses it: while it or work under it is open. */
    fun openByDefault(id: String): Boolean {
        if (id == STOPPED) return false
        val node = nodeById[id] ?: return false
        return !closed(node) || id in openUnder
    }

    /** The lines of a section top to bottom; `open` says which parts the person has opened or closed against the default. */
    fun lines(section: Section, open: Map<String, Boolean> = emptyMap()): List<Line> {
        val out = mutableListOf<Line>()
        fun isOpen(id: String) = open[id] ?: openByDefault(id)
        fun walk(node: PhoneTask.Tree.Node, depth: Int, seen: Set<String>) {
            val kids = byParent[node.id].orEmpty().filter { it.id !in seen }
            out += Line(node.id, depth, node, hasParts = kids.isNotEmpty())
            if (kids.isNotEmpty() && isOpen(node.id)) for (kid in kids) walk(kid, depth + 1, seen + node.id)
        }
        for (node in tops.getValue(section)) walk(node, 1, setOf(node.id))
        if (section == Section.done && stopped.isNotEmpty()) {
            out += Line(STOPPED, 1, null, stopped = stopped.size, hasParts = true)
            if (open[STOPPED] == true) for (node in stopped) walk(node, 2, setOf(node.id))
        }
        return out
    }

    /** The captain's choices, each under the key of the task whose card it was, oldest first. */
    val decisions: List<Decision>
        get() {
            val keys = nodeById.mapValues { it.value.key }
            return tree.choices.sortedBy { it.at }.map { Decision(keys[it.taskId], it) }
        }

    /** One choice: `key` is null for the record's own cards. */
    data class Decision(val key: String?, val choice: PhoneTask.Tree.Choice) {
        /** The button's words, then each answered question, joined into the lines the record shows. */
        val lines: List<String>
            get() = buildList {
                choice.chosen?.let { add(PhoneMessages.recordTreeChose(label = it)) }
                for (answer in choice.answers) add(PhoneMessages.recordTreeAnswer(labels = answer.labels.joinToString(", "), question = answer.question))
            }
    }

    companion object {
        const val STOPPED = "stopped"
    }
}
