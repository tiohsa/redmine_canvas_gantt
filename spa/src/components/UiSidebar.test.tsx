import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { UiSidebar } from './UiSidebar';
import { useTaskStore } from '../stores/TaskStore';
import { useUIStore } from '../stores/UIStore';
import type { Task } from '../types';
import { useEditMetaStore } from '../stores/EditMetaStore';
import { SIDEBAR_RESIZE_CURSOR, SIDEBAR_DRAG_EDGE_TOLERANCE } from '../constants';
import { resetCanvasGanttTestState } from '../test/testSetup';
import { buildColumnSettingsFromVisibleKeys } from '../components/sidebar/sidebarColumnSettings';
import { getColumnDefinitions } from '../components/sidebar/sidebarColumnCatalog';
import { parseDateOnly } from '../utils/dateOnly';

describe('UiSidebar', () => {
    const initialUpdateViewport = useTaskStore.getState().updateViewport;
    const initialScrollToTask = useTaskStore.getState().scrollToTask;

    const createMockDataTransfer = (): DataTransfer => {
        const values = new Map<string, string>();

        return {
            effectAllowed: 'all',
            dropEffect: 'move',
            setData: vi.fn((type: string, value: string) => {
                values.set(type, value);
            }),
            getData: vi.fn((type: string) => values.get(type) ?? '')
        } as unknown as DataTransfer;
    };

    const stubAnimationFrames = () => {
        const callbacks: FrameRequestCallback[] = [];
        const cancelAnimationFrame = vi.fn();

        vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
            callbacks.push(callback);
            return callbacks.length;
        }));
        vi.stubGlobal('cancelAnimationFrame', cancelAnimationFrame);

        return { callbacks, cancelAnimationFrame };
    };

    const createDragEvent = (
        type: 'dragStart' | 'dragOver' | 'dragEnd',
        element: Element,
        dataTransfer: DataTransfer,
        clientY?: number
    ) => {
        const event = createEvent[type](element, { dataTransfer });

        if (clientY !== undefined) {
            Object.defineProperty(event, 'clientY', {
                configurable: true,
                value: clientY
            });
        }

        return event;
    };

    const runNextAnimationFrame = async (callbacks: FrameRequestCallback[]) => {
        const callback = callbacks.shift();
        if (!callback) return;

        await act(async () => {
            callback(0);
        });
    };

    const expectNotificationSprite = (testId: string) => {
        const badge = screen.getByTestId(testId);
        const svg = badge.querySelector('svg');

        expect(svg).toBeInTheDocument();

        const useElement = svg?.querySelector('use');
        expect(useElement).toBeInTheDocument();
        expect(useElement?.getAttribute('href') ?? useElement?.getAttribute('xlink:href')).toMatch(/^#/);
    };

    beforeEach(() => {
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        resetCanvasGanttTestState();
        useTaskStore.setState({ autoSave: true });
    });

    afterEach(() => {
        useTaskStore.setState({
            updateViewport: initialUpdateViewport,
            scrollToTask: initialScrollToTask
        });
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('shows task id column', () => {
        const columnSettings = buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['id']);
        useUIStore.setState({ visibleColumns: ['id'], columnSettings });

        useTaskStore.setState({
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 0,
                scale: 1,
                width: 800,
                height: 600,
                rowHeight: 32
            },
            groupByProject: false
        });

        const task: Task = {
            id: '123',
            subject: 'Task 123',
            startDate: 0,
            dueDate: 1,
            ratioDone: 0,
            statusId: 1,
            lockVersion: 0,
            editable: true,
            rowIndex: 0,
            hasChildren: false
        };

        useTaskStore.getState().setTasks([task]);

        render(<UiSidebar />);

        expect(screen.getByText('ID')).toBeInTheDocument();
        expect(screen.getByTestId('task-id-123')).toHaveTextContent('123');
    });

    it.each(['first', 'third'])('selects only the right-clicked sidebar task %s', (targetId) => {
        useTaskStore.setState({ viewport: { startDate: 0, scrollX: 0, scrollY: 0, scale: 1, width: 800, height: 600, rowHeight: 32 }, groupByProject: false });
        const tasks: Task[] = ['first', 'second', 'third'].map((id, rowIndex) => ({
            id, subject: id, ratioDone: 0, statusId: 1, lockVersion: 0, editable: true, rowIndex, hasChildren: false
        }));
        useTaskStore.getState().setTasks(tasks);
        useTaskStore.setState({ selectedTaskId: 'second', selectedTaskIds: ['first', 'second'], selectionAnchorId: 'first' });
        render(<UiSidebar />);
        const row = screen.getByTestId(`cell-${targetId}-subject`).closest('.task-row')!;
        fireEvent.contextMenu(row, { clientX: 15, clientY: 25 });
        expect(useTaskStore.getState()).toMatchObject({ selectedTaskId: targetId, selectedTaskIds: [targetId],
            selectionAnchorId: targetId, contextMenu: { taskId: targetId, x: 15, y: 25 } });
    });

    it('clears multi-selection when right-clicking blank sidebar space', () => {
        useTaskStore.setState({ selectedTaskId: 'second', selectedTaskIds: ['first', 'second'], selectionAnchorId: 'first' });
        render(<UiSidebar />);
        fireEvent.contextMenu(screen.getByTestId('sidebar-body'));
        expect(useTaskStore.getState()).toMatchObject({ selectedTaskId: null, selectedTaskIds: [], selectionAnchorId: null });
    });

    it('renders the author as read-only metadata', () => {
        const columnSettings = buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['author']);
        useUIStore.setState({ visibleColumns: ['author'], columnSettings });
        useTaskStore.setState({
            viewport: { startDate: 0, scrollX: 0, scrollY: 0, scale: 1, width: 800, height: 600, rowHeight: 32 },
            groupByProject: false
        });
        useTaskStore.getState().setTasks([{
            id: 'author-task',
            subject: 'Authored task',
            authorId: 9,
            authorName: 'Original Author',
            ratioDone: 0,
            statusId: 1,
            lockVersion: 1,
            editable: true,
            rowIndex: 0,
            hasChildren: false
        }]);

        render(<UiSidebar />);

        const cell = screen.getByTestId('cell-author-task-author');
        expect(cell).toHaveTextContent('Original Author');
        expect(cell.querySelector('.task-cell-editable')).toBeNull();
    });

    it('renders spent hours in [h]:mm format', () => {
        const columnSettings = buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['spentHours']);
        useUIStore.setState({ visibleColumns: ['spentHours'], columnSettings });
        useTaskStore.setState({
            viewport: { startDate: 0, scrollX: 0, scrollY: 0, scale: 1, width: 800, height: 600, rowHeight: 32 },
            groupByProject: false
        });
        useTaskStore.getState().setTasks([{
            id: 'spent-hours-task',
            subject: 'Spent hours task',
            spentHours: 1.5,
            ratioDone: 0,
            statusId: 1,
            lockVersion: 1,
            editable: true,
            rowIndex: 0,
            hasChildren: false
        }]);

        render(<UiSidebar />);

        expect(screen.getByTestId('cell-spent-hours-task-spentHours')).toHaveTextContent('1:30');
    });

    it('renders the subject tracker icon from the trackerId map', () => {
        const columnSettings = buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['subject']);
        useUIStore.setState({ visibleColumns: ['subject'], columnSettings });
        const previousSettings = window.RedmineCanvasGantt?.settings;
        try {
            window.RedmineCanvasGantt = {
                ...window.RedmineCanvasGantt!,
                settings: {
                    ...(window.RedmineCanvasGantt?.settings ?? {}),
                    tracker_icon_map: '{"7":"bug"}'
                }
            };

            useTaskStore.setState({
                viewport: {
                    startDate: 0,
                    scrollX: 0,
                    scrollY: 0,
                    scale: 1,
                    width: 800,
                    height: 600,
                    rowHeight: 32
                },
                groupByProject: false
            });

            const task: Task = {
                id: '127',
                subject: 'Mapped tracker task',
                trackerId: 7,
                trackerName: '機能',
                startDate: 0,
                dueDate: 1,
                ratioDone: 0,
                statusId: 1,
                lockVersion: 0,
                editable: true,
                rowIndex: 0,
                hasChildren: false
            };

            useTaskStore.getState().setTasks([task]);

            render(<UiSidebar />);

            expect(screen.getByTestId('tracker-icon-defect')).toBeInTheDocument();
        } finally {
            window.RedmineCanvasGantt = {
                ...window.RedmineCanvasGantt!,
                settings: previousSettings ?? {}
            };
        }
    });

    it('shows a visible border between sidebar columns', () => {
        const columnSettings = buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['id', 'subject']);
        useUIStore.setState({ visibleColumns: ['id', 'subject'], columnSettings });

        useTaskStore.setState({
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 0,
                scale: 1,
                width: 800,
                height: 600,
                rowHeight: 32
            },
            groupByProject: false
        });

        const task: Task = {
            id: '124',
            subject: 'Border visibility task',
            startDate: 0,
            dueDate: 1,
            ratioDone: 0,
            statusId: 1,
            lockVersion: 0,
            editable: true,
            rowIndex: 0,
            hasChildren: false
        };

        useTaskStore.getState().setTasks([task]);

        render(<UiSidebar />);

        expect(screen.getByTestId('sidebar-header-id')).toHaveStyle({ borderRight: '1px solid #e0e0e0' });

        const cellWrapper = screen.getByTestId('cell-124-id').parentElement;
        expect(cellWrapper).toBeTruthy();
        expect(cellWrapper).toHaveStyle({ borderRight: '1px solid #e0e0e0' });
        expect(screen.getByTestId('task-row-124')).toHaveStyle({ borderBottom: '1px solid #e0e0e0' });
        expect(screen.queryByTestId('sidebar-column-resize-handle-subject')).not.toBeInTheDocument();
    });

    it('keeps closed task row background unchanged, mutes text, strikes only the subject, and renders a closed badge', () => {
        const columnSettings = buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['id', 'subject', 'status']);
        useUIStore.setState({ visibleColumns: ['id', 'subject', 'status'], columnSettings });

        useTaskStore.setState({
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 0,
                scale: 1,
                width: 800,
                height: 600,
                rowHeight: 32
            },
            groupByProject: false,
            taskStatuses: [
                { id: 1, name: 'New', isClosed: false },
                { id: 9, name: 'Closed', isClosed: true }
            ]
        });

        const openTask: Task = {
            id: '128',
            subject: 'Open task',
            startDate: 0,
            dueDate: 1,
            ratioDone: 0,
            statusId: 1,
            lockVersion: 0,
            editable: true,
            rowIndex: 0,
            hasChildren: false
        };
        const closedTask: Task = {
            id: '129',
            subject: 'Closed task',
            startDate: 0,
            dueDate: 1,
            ratioDone: 100,
            statusId: 9,
            lockVersion: 0,
            editable: true,
            rowIndex: 1,
            hasChildren: false
        };

        useTaskStore.getState().setTasks([openTask, closedTask]);

        render(<UiSidebar />);

        expect(screen.getByText('Open task')).toHaveStyle({ textDecoration: 'none' });

        expect(screen.getByTestId('task-row-129')).not.toHaveStyle({ backgroundColor: '#f5f5f5' });
        expect(screen.getByTestId('task-row-129')).toHaveStyle({ color: '#8e8e93' });
        expect(screen.getByText('Closed task')).toHaveStyle({
            color: '#8e8e93',
            textDecoration: 'line-through'
        });
        expect(screen.getByTestId('task-id-129')).not.toHaveStyle({ textDecoration: 'line-through' });

        const closedBadge = screen.getByTestId('task-status-badge-129');
        expect(closedBadge).toHaveTextContent('Closed');
        expect(closedBadge).toHaveStyle({
            backgroundColor: '#e8f5e9',
            color: '#2e7d32'
        });
    });

    it('hides hierarchy guide lines when the toggle is off', () => {
        const columnSettings = buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['subject']);
        useUIStore.setState({ visibleColumns: ['subject'], columnSettings, showHierarchyLines: true });

        const task: Task = {
            id: '126',
            subject: 'Hierarchy line task',
            startDate: 0,
            dueDate: 1,
            ratioDone: 0,
            statusId: 1,
            lockVersion: 0,
            editable: true,
            rowIndex: 0,
            hasChildren: true,
            treeLevelGuides: [true, true],
            isLastChild: false
        };

        useTaskStore.setState({
            tasks: [task],
            layoutRows: [{ type: 'task', taskId: task.id, rowIndex: 0 }],
            rowCount: 1,
            selectedTaskId: null,
            taskExpansion: {},
            projectExpansion: {},
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 0,
                scale: 1,
                width: 800,
                height: 600,
                rowHeight: 32
            }
        });

        const { rerender } = render(<UiSidebar />);

        expect(screen.getAllByTestId('task-tree-guide-line')).not.toHaveLength(0);
        expect(screen.getAllByTestId('task-tree-parent-guide')).not.toHaveLength(0);
        expect(screen.getAllByTestId('task-tree-current-guide')).not.toHaveLength(0);
        expect(screen.getAllByTestId('task-tree-branch-guide')).not.toHaveLength(0);
        expect(screen.getAllByTestId('task-tree-guide-line')[0]).toHaveStyle({ left: '45px' });
        expect(screen.getAllByTestId('task-tree-parent-guide')[0]).toHaveStyle({ left: '61px' });
        expect(screen.getAllByTestId('task-tree-current-guide')[0]).toHaveStyle({ left: '77px' });
        expect(screen.getAllByTestId('task-tree-branch-guide')[0]).toHaveStyle({
            left: '61px',
            width: '16px'
        });
        const expansionButton = screen.getByTestId('cell-126-subject').querySelector('button');
        expect(expansionButton).toHaveStyle({
            left: '37px',
            transform: 'translate(-50%, -50%)',
            zIndex: '3'
        });

        act(() => {
            useUIStore.setState({ showHierarchyLines: false });
        });
        rerender(<UiSidebar />);

        expect(screen.queryAllByTestId('task-tree-guide-line')).toHaveLength(0);
        expect(screen.queryAllByTestId('task-tree-parent-guide')).toHaveLength(0);
        expect(screen.queryAllByTestId('task-tree-current-guide')).toHaveLength(0);
        expect(screen.queryAllByTestId('task-tree-branch-guide')).toHaveLength(0);
        const firstGuideSpacerWhenHidden = document.querySelector('.task-subject-cell > div > div');
        expect(firstGuideSpacerWhenHidden).toHaveStyle({ width: '16px' });
    });

    it('connects a last child hierarchy branch to its immediate parent line when the parent guide does not continue', () => {
        const columnSettings = buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['subject']);
        useUIStore.setState({ visibleColumns: ['subject'], columnSettings, showHierarchyLines: true });

        const task: Task = {
            id: '130',
            subject: 'Last child task',
            startDate: 0,
            dueDate: 1,
            ratioDone: 0,
            statusId: 1,
            lockVersion: 0,
            editable: true,
            rowIndex: 0,
            hasChildren: false,
            treeLevelGuides: [false],
            isLastChild: true
        };

        useTaskStore.setState({
            tasks: [task],
            layoutRows: [{ type: 'task', taskId: task.id, rowIndex: 0 }],
            rowCount: 1,
            selectedTaskId: null,
            taskExpansion: {},
            projectExpansion: {},
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 0,
                scale: 1,
                width: 800,
                height: 600,
                rowHeight: 32
            }
        });

        render(<UiSidebar />);

        const parentLine = screen.getByTestId('task-tree-parent-guide');
        const branchLine = screen.getByTestId('task-tree-branch-guide');

        expect(parentLine).toHaveStyle({
            left: '45px',
            top: '-1px',
            bottom: '50%'
        });
        expect(branchLine).toHaveStyle({
            left: '45px',
            width: '16px'
        });
    });

    it('overlaps parent and child hierarchy vertical lines across row borders', () => {
        const columnSettings = buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['subject']);
        useUIStore.setState({ visibleColumns: ['subject'], columnSettings, showHierarchyLines: true });

        const parent: Task = {
            id: '131',
            subject: 'Parent task',
            startDate: 0,
            dueDate: 1,
            ratioDone: 0,
            statusId: 1,
            lockVersion: 0,
            editable: true,
            rowIndex: 0,
            hasChildren: true,
            treeLevelGuides: [],
            isLastChild: true
        };
        const child: Task = {
            id: '132',
            subject: 'Last child task',
            startDate: 0,
            dueDate: 1,
            ratioDone: 0,
            statusId: 1,
            lockVersion: 0,
            editable: true,
            rowIndex: 1,
            hasChildren: false,
            treeLevelGuides: [false],
            isLastChild: true
        };

        useTaskStore.setState({
            tasks: [parent, child],
            layoutRows: [
                { type: 'task', taskId: parent.id, rowIndex: 0 },
                { type: 'task', taskId: child.id, rowIndex: 1 }
            ],
            rowCount: 2,
            selectedTaskId: null,
            taskExpansion: {},
            projectExpansion: {},
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 0,
                scale: 1,
                width: 800,
                height: 600,
                rowHeight: 32
            }
        });

        render(<UiSidebar />);

        expect(screen.getByTestId('task-tree-current-guide')).toHaveStyle({
            left: '45px',
            bottom: '-1px'
        });
        expect(screen.getByTestId('task-tree-parent-guide')).toHaveStyle({
            left: '45px',
            top: '-1px',
            bottom: '50%'
        });
    });

    it('draws ancestor and parent hierarchy lines for descendants before a following sibling', () => {
        const columnSettings = buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['subject']);
        useUIStore.setState({ visibleColumns: ['subject'], columnSettings, showHierarchyLines: true });

        const task: Task = {
            id: '133',
            subject: 'Nested child before following sibling',
            startDate: 0,
            dueDate: 1,
            ratioDone: 0,
            statusId: 1,
            lockVersion: 0,
            editable: true,
            rowIndex: 0,
            hasChildren: false,
            treeLevelGuides: [true, false],
            isLastChild: true
        };

        useTaskStore.setState({
            tasks: [task],
            layoutRows: [{ type: 'task', taskId: task.id, rowIndex: 0 }],
            rowCount: 1,
            selectedTaskId: null,
            taskExpansion: {},
            projectExpansion: {},
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 0,
                scale: 1,
                width: 800,
                height: 600,
                rowHeight: 32
            }
        });

        render(<UiSidebar />);

        expect(screen.getByTestId('task-tree-guide-line')).toHaveStyle({
            left: '45px',
            top: '-1px',
            bottom: '0px'
        });
        expect(screen.getByTestId('task-tree-parent-guide')).toHaveStyle({
            left: '61px',
            top: '-1px',
            bottom: '50%'
        });
        expect(screen.getByTestId('task-tree-branch-guide')).toHaveStyle({
            left: '61px',
            width: '16px'
        });
    });

    it('does not draw hierarchy connector branches for root tasks', () => {
        const columnSettings = buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['subject']);
        useUIStore.setState({ visibleColumns: ['subject'], columnSettings, showHierarchyLines: true });

        const task: Task = {
            id: '127',
            subject: 'Root task',
            startDate: 0,
            dueDate: 1,
            ratioDone: 0,
            statusId: 1,
            lockVersion: 0,
            editable: true,
            rowIndex: 0,
            hasChildren: true,
            treeLevelGuides: [],
            isLastChild: true
        };

        useTaskStore.setState({
            tasks: [task],
            layoutRows: [{ type: 'task', taskId: task.id, rowIndex: 0 }],
            rowCount: 1,
            selectedTaskId: null,
            taskExpansion: {},
            projectExpansion: {},
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 0,
                scale: 1,
                width: 800,
                height: 600,
                rowHeight: 32
            }
        });

        render(<UiSidebar />);

        expect(screen.queryAllByTestId('task-tree-guide-line')).toHaveLength(0);
        expect(screen.queryAllByTestId('task-tree-parent-guide')).toHaveLength(0);
        expect(screen.queryAllByTestId('task-tree-current-guide')).toHaveLength(1);
        expect(screen.getByTestId('task-tree-current-guide')).toHaveStyle({ left: '45px' });
        expect(screen.queryAllByTestId('task-tree-branch-guide')).toHaveLength(0);
        const expansionButton = screen.getByTestId('cell-127-subject').querySelector('button');
        expect(expansionButton).toHaveStyle({
            left: '37px',
            transform: 'translate(-50%, -50%)',
            zIndex: '3'
        });
    });

    it('keeps task rows draggable while using pointer cursor', () => {
        const columnSettings = buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['id', 'status']);
        useUIStore.setState({ visibleColumns: ['id', 'status'], columnSettings });

        useTaskStore.setState({
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 0,
                scale: 1,
                width: 800,
                height: 600,
                rowHeight: 32
            },
            groupByProject: false
        });

        const task: Task = {
            id: '125',
            subject: 'Draggable task',
            startDate: 0,
            dueDate: 1,
            ratioDone: 0,
            statusId: 1,
            statusName: 'New',
            lockVersion: 0,
            editable: true,
            rowIndex: 0,
            hasChildren: false
        };

        useTaskStore.getState().setTasks([task]);

        render(<UiSidebar />);

        const taskRow = screen.getByTestId('task-row-125');
        expect(taskRow).toHaveAttribute('draggable', 'true');
        expect(getComputedStyle(taskRow).cursor).toBe('pointer');
    });

    it('prevents drag start when mouse is near the right edge of the sidebar', () => {
        const columnSettings = buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['subject']);
        useUIStore.setState({ visibleColumns: ['subject'], columnSettings });

        useTaskStore.setState({
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 0,
                scale: 1,
                width: 800,
                height: 600,
                rowHeight: 32
            },
            groupByProject: false
        });

        const task: Task = {
            id: '127',
            subject: 'Edge drag test task',
            startDate: 0,
            dueDate: 1,
            ratioDone: 0,
            statusId: 1,
            lockVersion: 0,
            editable: true,
            rowIndex: 0,
            hasChildren: false
        };

        useTaskStore.getState().setTasks([task]);

        render(<UiSidebar />);

        const taskRow = screen.getByTestId('task-row-127');

        // Mock getBoundingClientRect
        vi.spyOn(taskRow, 'getBoundingClientRect').mockReturnValue({
            right: 300,
            width: 300,
            left: 0,
            top: 0,
            bottom: 32,
            height: 32,
            x: 0,
            y: 0,
            toJSON: () => { }
        } as DOMRect);

        const dataTransfer = createMockDataTransfer();

        // Case 1: Near the edge (within SIDEBAR_DRAG_EDGE_TOLERANCE)
        const edgeEvent = createDragEvent('dragStart', taskRow, dataTransfer);
        Object.defineProperty(edgeEvent, 'clientX', { value: 300 - (SIDEBAR_DRAG_EDGE_TOLERANCE - 5) });

        const preventDefaultSpy = vi.spyOn(edgeEvent, 'preventDefault');

        fireEvent(taskRow, edgeEvent);

        expect(preventDefaultSpy).toHaveBeenCalled();
        expect(dataTransfer.setData).not.toHaveBeenCalled();

        // Case 2: Far from the edge
        const centerEvent = createDragEvent('dragStart', taskRow, dataTransfer);
        centerEvent.preventDefault = vi.fn();
        Object.defineProperty(centerEvent, 'clientX', { value: 300 - (SIDEBAR_DRAG_EDGE_TOLERANCE + 5) });

        fireEvent(taskRow, centerEvent);

        expect(centerEvent.preventDefault).not.toHaveBeenCalled();
        expect(dataTransfer.setData).toHaveBeenCalledWith('text/plain', '127');
    });

    it('uses ew-resize and restores previous body styles during column resize', async () => {
        const columnSettings = buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['id', 'status', 'ratioDone']);
        useUIStore.setState({ visibleColumns: ['id', 'status', 'ratioDone'], columnSettings });

        useTaskStore.setState({
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 0,
                scale: 1,
                width: 800,
                height: 600,
                rowHeight: 32
            },
            groupByProject: false
        });

        const task: Task = {
            id: '126',
            subject: 'Resizable column task',
            startDate: 0,
            dueDate: 1,
            ratioDone: 0,
            statusId: 1,
            statusName: 'New',
            lockVersion: 0,
            editable: true,
            rowIndex: 0,
            hasChildren: false
        };

        useTaskStore.getState().setTasks([task]);

        render(<UiSidebar />);

        const resizeHandle = screen.getByTestId('sidebar-column-resize-handle-status');
        document.body.style.cursor = 'crosshair';
        document.body.style.userSelect = 'text';

        fireEvent.mouseDown(resizeHandle, { clientX: 320 });

        await waitFor(() => {
            expect(resizeHandle).toHaveStyle(`cursor: ${SIDEBAR_RESIZE_CURSOR}`);
            expect(document.body.style.cursor).toBe(SIDEBAR_RESIZE_CURSOR);
            expect(document.body.style.userSelect).toBe('none');
        });

        fireEvent.mouseUp(window);

        await waitFor(() => {
            expect(document.body.style.cursor).toBe('crosshair');
            expect(document.body.style.userSelect).toBe('text');
        });
    });

    it('double click on start date cell starts inline edit and saves', async () => {
        const taskId = '123';

        window.RedmineCanvasGantt = {
            projectId: 1,
            apiBase: '/projects/1/canvas_gantt',
            redmineBase: '',
            authToken: 'token',
            apiKey: 'key',
            i18n: { button_edit: 'Edit', field_subject: 'Subject', field_assigned_to: 'Assignee', field_status: 'Status', field_done_ratio: 'Done', field_due_date: 'Due', label_none: 'Unassigned' },
            settings: { inline_edit_start_date: '1' }
        };

        useUIStore.setState({ visibleColumns: ['id', 'startDate'], columnSettings: buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['id', 'startDate']) });
        useEditMetaStore.setState({
            metaByTaskId: {
                '123': {
                    task: {
                        id: '123',
                        subject: 'Old',
                        assignedToId: null,
                        statusId: 1,
                        doneRatio: 0,
                        dueDate: '2025-01-05',
                        startDate: '2025-01-01',
                        priorityId: 1,
                        categoryId: null,
                        estimatedHours: null,
                        projectId: 1,
                        trackerId: 1,
                        fixedVersionId: null,
                        lockVersion: 1
                    },
                    editable: {
                        subject: true,
                        assignedToId: true,
                        statusId: true,
                        doneRatio: true,
                        dueDate: true,
                        startDate: true,
                        priorityId: true,
                        categoryId: true,
                        estimatedHours: true,
                        projectId: true,
                        trackerId: true,
                        fixedVersionId: true,
                        customFieldValues: true
                    },
                    options: {
                        statuses: [],
                        assignees: [],
                        priorities: [],
                        categories: [],
                        projects: [],
                        trackers: [],
                        versions: [],
                        customFields: []
                    },
                    customFieldValues: {}
                }
            },
            loadingByTaskId: {},
            error: null
        });

        useTaskStore.setState({
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 0,
                scale: 1,
                width: 800,
                height: 600,
                rowHeight: 32
            },
            groupByProject: false,
            selectedTaskId: null,
            modifiedTaskIds: new Set()
        });

        const task: Task = {
            id: taskId,
            subject: 'Old',
            startDate: parseDateOnly('2025-01-01')!,
            dueDate: parseDateOnly('2025-01-05')!,
            ratioDone: 0,
            statusId: 1,
            lockVersion: 1,
            editable: true,
            rowIndex: 0,
            hasChildren: false
        };

        useTaskStore.getState().setTasks([task]);

        const fetchMock = vi.fn(async (_input, init?: RequestInit) => {
            const fields = (JSON.parse(String(init?.body)) as { task?: Record<string, unknown> }).task ?? {};
            return {
                ok: true,
                json: async () => ({
                    status: 'ok', task_id: Number(taskId), revision: 2, lock_version: 2,
                    entity: { id: Number(taskId), lock_version: 2, start_date: fields.start_date }
                })
            };
        });
        vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch);

        render(<UiSidebar />);

        const cell = await screen.findByTestId(`cell-${taskId}-startDate`);
        await act(async () => {
            fireEvent.doubleClick(cell);
        });

        const day = await screen.findByRole('gridcell', {
            name: 'Choose Thursday, January 2nd, 2025'
        });
        await act(async () => {
            fireEvent.click(day);
        });

        // Date changes should update local state only (for batch save)
        await waitFor(() => {
            const t = useTaskStore.getState().allTasks[0];
            const expectedDate = parseDateOnly('2025-01-02');
            expect(t?.startDate).toBe(expectedDate);
        });
        await waitFor(() => {
            expect(fetchMock).toHaveBeenCalledWith(
                expect.stringContaining('/canvas_gantt/tasks/123.json'),
                expect.objectContaining({ method: 'PATCH' })
            );
        });

        // A successful inline operation commits its matching local patch.
        expect(useTaskStore.getState().modifiedTaskIds.has(taskId)).toBe(false);
        expect(useTaskStore.getState().serverTaskSnapshot.entitiesById[taskId]?.startDate)
            .toBe(parseDateOnly('2025-01-02'));
    });

    it('shows the version inline edit empty option using the version-specific unset label', async () => {
        const taskId = '124';

        window.RedmineCanvasGantt = {
            projectId: 1,
            apiBase: '/projects/1/canvas_gantt',
            redmineBase: '',
            authToken: 'token',
            apiKey: 'key',
            i18n: {
                button_edit: 'Edit',
                field_version: 'Target Version',
                label_none: '未設定',
                label_unassigned: '担当なし'
            }
        };

        useUIStore.setState({
            visibleColumns: ['id', 'version'],
            columnSettings: buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['id', 'version'])
        });
        useTaskStore.setState({
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 0,
                scale: 1,
                width: 800,
                height: 600,
                rowHeight: 32
            },
            groupByProject: false,
            selectedTaskId: null,
            customFields: []
        });
        useEditMetaStore.setState({
            metaByTaskId: {
                [taskId]: {
                    task: {
                        id: taskId,
                        subject: 'Version task',
                        assignedToId: null,
                        statusId: 1,
                        doneRatio: 0,
                        dueDate: '2025-01-01',
                        startDate: '2025-01-01',
                        priorityId: 1,
                        categoryId: null,
                        estimatedHours: null,
                        projectId: 1,
                        trackerId: 1,
                        fixedVersionId: null,
                        lockVersion: 1
                    },
                    editable: {
                        subject: true,
                        assignedToId: true,
                        statusId: true,
                        doneRatio: true,
                        dueDate: true,
                        startDate: true,
                        priorityId: true,
                        categoryId: true,
                        estimatedHours: true,
                        projectId: true,
                        trackerId: true,
                        fixedVersionId: true,
                        customFieldValues: true
                    },
                    options: {
                        statuses: [],
                        assignees: [],
                        priorities: [],
                        categories: [],
                        projects: [],
                        trackers: [],
                        versions: [{ id: 7, name: 'Release 1' }],
                        customFields: []
                    },
                    customFieldValues: {}
                }
            },
            loadingByTaskId: {},
            error: null
        });

        const task: Task = {
            id: taskId,
            subject: 'Version task',
            startDate: parseDateOnly('2025-01-01')!,
            dueDate: parseDateOnly('2025-01-05')!,
            ratioDone: 0,
            statusId: 1,
            lockVersion: 1,
            editable: true,
            rowIndex: 0,
            hasChildren: false
        };
        useTaskStore.getState().setTasks([task]);

        render(<UiSidebar />);

        const cell = await screen.findByTestId(`cell-${taskId}-version`);
        fireEvent.doubleClick(cell);

        const select = await screen.findByRole('combobox');
        expect(screen.getByRole('option', { name: '未設定' })).toBeInTheDocument();
        expect(screen.queryByRole('option', { name: '担当なし' })).not.toBeInTheDocument();
        expect(select).toBeInTheDocument();
    });

    it('saves assignee inline edits with assigned_to_id and updates the displayed assignee', async () => {
        const taskId = '128';

        window.RedmineCanvasGantt = {
            projectId: 1,
            apiBase: '/projects/1/canvas_gantt',
            redmineBase: '',
            authToken: 'token',
            apiKey: 'key',
            i18n: {
                button_edit: 'Edit',
                field_assigned_to: 'Assignee',
                label_unassigned: 'Unassigned'
            },
            settings: { inline_edit_assigned_to: '1' }
        };

        useUIStore.setState({
            visibleColumns: ['id', 'assignee'],
            columnSettings: buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['id', 'assignee']),
            activeInlineEdit: null
        });
        useTaskStore.setState({
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 0,
                scale: 1,
                width: 800,
                height: 600,
                rowHeight: 32
            },
            groupByProject: false,
            selectedTaskId: null,
            customFields: []
        });
        useEditMetaStore.setState({
            metaByTaskId: {
                [taskId]: {
                    task: {
                        id: taskId,
                        subject: 'Assignee task',
                        assignedToId: 10,
                        statusId: 1,
                        doneRatio: 0,
                        dueDate: '2025-01-01',
                        startDate: '2025-01-01',
                        priorityId: 1,
                        categoryId: null,
                        estimatedHours: null,
                        projectId: 1,
                        trackerId: 1,
                        fixedVersionId: null,
                        lockVersion: 1
                    },
                    editable: {
                        subject: true,
                        assignedToId: true,
                        statusId: true,
                        doneRatio: true,
                        dueDate: true,
                        startDate: true,
                        priorityId: true,
                        categoryId: true,
                        estimatedHours: true,
                        projectId: true,
                        trackerId: true,
                        fixedVersionId: true,
                        customFieldValues: true
                    },
                    options: {
                        statuses: [],
                        assignees: [{ id: 10, name: 'Alice Able' }, { id: 11, name: 'Bob Brown' }],
                        priorities: [],
                        categories: [],
                        projects: [],
                        trackers: [],
                        versions: [],
                        customFields: []
                    },
                    customFieldValues: {}
                }
            },
            loadingByTaskId: {},
            error: null
        });

        const task: Task = {
            id: taskId,
            subject: 'Assignee task',
            assignedToId: 10,
            assignedToName: 'Alice Able',
            startDate: parseDateOnly('2025-01-01')!,
            dueDate: parseDateOnly('2025-01-05')!,
            ratioDone: 0,
            statusId: 1,
            lockVersion: 1,
            editable: true,
            rowIndex: 0,
            hasChildren: false
        };
        useTaskStore.getState().setTasks([task]);

        vi.stubGlobal('fetch', vi.fn(async (_input, init?: RequestInit) => {
            const fields = (JSON.parse(String(init?.body)) as { task?: Record<string, unknown> }).task ?? {};
            return {
                ok: true,
                json: async () => ({
                    status: 'ok', task_id: Number(taskId), revision: 2, lock_version: 2,
                    entity: {
                        id: Number(taskId), lock_version: 2,
                        assigned_to_id: fields.assigned_to_id === '' ? null : fields.assigned_to_id,
                        assigned_to_name: fields.assigned_to_id === '' ? null : 'Bob Brown'
                    }
                })
            };
        }) as unknown as typeof fetch);

        render(<UiSidebar />);

        const cell = await screen.findByTestId(`cell-${taskId}-assignee`);
        fireEvent.doubleClick(cell);

        const select = await screen.findByRole('combobox');
        fireEvent.change(select, { target: { value: '11' } });

        await waitFor(() => {
            const patchCall = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === 'PATCH');
            expect(patchCall).toBeTruthy();
            const body = JSON.parse(String(patchCall?.[1]?.body));
            expect(body.task).toMatchObject({ assigned_to_id: 11, lock_version: 1 });
        });

        await waitFor(() => {
            const updated = useTaskStore.getState().allTasks.find((current) => current.id === taskId);
            expect(updated?.assignedToId).toBe(11);
            expect(updated?.assignedToName).toBe('Bob Brown');
            expect(updated?.lockVersion).toBe(2);
            expect(screen.getByTitle('Bob Brown')).toBeInTheDocument();
        });
    });

    it('saves unassigned assignee inline edits as a blank Redmine value and clears local assignee state', async () => {
        const taskId = '129';

        window.RedmineCanvasGantt = {
            projectId: 1,
            apiBase: '/projects/1/canvas_gantt',
            redmineBase: '',
            authToken: 'token',
            apiKey: 'key',
            i18n: {
                button_edit: 'Edit',
                field_assigned_to: 'Assignee',
                label_unassigned: 'Unassigned'
            },
            settings: { inline_edit_assigned_to: '1' }
        };

        useUIStore.setState({
            visibleColumns: ['id', 'assignee'],
            columnSettings: buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['id', 'assignee']),
            activeInlineEdit: null
        });
        useTaskStore.setState({
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 0,
                scale: 1,
                width: 800,
                height: 600,
                rowHeight: 32
            },
            groupByProject: false,
            selectedTaskId: null,
            customFields: []
        });
        useEditMetaStore.setState({
            metaByTaskId: {
                [taskId]: {
                    task: {
                        id: taskId,
                        subject: 'Unassign task',
                        assignedToId: 10,
                        statusId: 1,
                        doneRatio: 0,
                        dueDate: '2025-01-01',
                        startDate: '2025-01-01',
                        priorityId: 1,
                        categoryId: null,
                        estimatedHours: null,
                        projectId: 1,
                        trackerId: 1,
                        fixedVersionId: null,
                        lockVersion: 1
                    },
                    editable: {
                        subject: true,
                        assignedToId: true,
                        statusId: true,
                        doneRatio: true,
                        dueDate: true,
                        startDate: true,
                        priorityId: true,
                        categoryId: true,
                        estimatedHours: true,
                        projectId: true,
                        trackerId: true,
                        fixedVersionId: true,
                        customFieldValues: true
                    },
                    options: {
                        statuses: [],
                        assignees: [{ id: 10, name: 'Alice Able' }],
                        priorities: [],
                        categories: [],
                        projects: [],
                        trackers: [],
                        versions: [],
                        customFields: []
                    },
                    customFieldValues: {}
                }
            },
            loadingByTaskId: {},
            error: null
        });

        const task: Task = {
            id: taskId,
            subject: 'Unassign task',
            assignedToId: 10,
            assignedToName: 'Alice Able',
            startDate: parseDateOnly('2025-01-01')!,
            dueDate: parseDateOnly('2025-01-05')!,
            ratioDone: 0,
            statusId: 1,
            lockVersion: 1,
            editable: true,
            rowIndex: 0,
            hasChildren: false
        };
        useTaskStore.getState().setTasks([task]);

        vi.stubGlobal('fetch', vi.fn(async (_input, init?: RequestInit) => {
            const fields = (JSON.parse(String(init?.body)) as { task?: Record<string, unknown> }).task ?? {};
            return {
                ok: true,
                json: async () => ({
                    status: 'ok', task_id: Number(taskId), revision: 2, lock_version: 2,
                    entity: {
                        id: Number(taskId), lock_version: 2,
                        assigned_to_id: fields.assigned_to_id === '' ? null : fields.assigned_to_id,
                        assigned_to_name: fields.assigned_to_id === '' ? null : 'Bob Brown'
                    }
                })
            };
        }) as unknown as typeof fetch);

        render(<UiSidebar />);

        const cell = await screen.findByTestId(`cell-${taskId}-assignee`);
        fireEvent.doubleClick(cell);

        const select = await screen.findByRole('combobox');
        fireEvent.change(select, { target: { value: '' } });

        await waitFor(() => {
            const patchCall = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === 'PATCH');
            expect(patchCall).toBeTruthy();
            const body = JSON.parse(String(patchCall?.[1]?.body));
            expect(body.task).toMatchObject({ assigned_to_id: '', lock_version: 1 });
        });

        await waitFor(() => {
            const updated = useTaskStore.getState().allTasks.find((current) => current.id === taskId);
            expect(updated?.assignedToId).toBeNull();
            expect(updated?.assignedToName).toBeNull();
            expect(updated?.lockVersion).toBe(2);
        });
    });

    it('shows tooltip on task subject hover', () => {
        useUIStore.setState({ visibleColumns: ['subject'], columnSettings: buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['subject']) });

        useTaskStore.setState({
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 0,
                scale: 1,
                width: 800,
                height: 600,
                rowHeight: 32
            },
            groupByProject: false
        });

        const task: Task = {
            id: '124',
            subject: 'Long Task Subject For Tooltip Test',
            startDate: 0,
            dueDate: 1,
            ratioDone: 0,
            statusId: 1,
            lockVersion: 0,
            editable: true,
            rowIndex: 0,
            hasChildren: false
        };

        useTaskStore.getState().setTasks([task]);

        render(<UiSidebar />);

        const subjectLink = screen.getByText('Long Task Subject For Tooltip Test');
        expect(subjectLink).toHaveAttribute('data-tooltip', 'Long Task Subject For Tooltip Test');
    });

    it('opens issue dialog and link href with redmineBase prefix', async () => {
        window.RedmineCanvasGantt = {
            ...(window.RedmineCanvasGantt ?? {
                projectId: 1,
                apiBase: '',
                redmineBase: '',
                authToken: '',
                apiKey: '',
                nonWorkingWeekDays: [],
                i18n: {}
            }),
            redmineBase: '/redmine'
        };

        useUIStore.setState({ visibleColumns: ['subject'], columnSettings: buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['subject']) });
        useTaskStore.setState({
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 0,
                scale: 1,
                width: 800,
                height: 600,
                rowHeight: 32
            },
            groupByProject: false
        });

        const task: Task = {
            id: '321',
            subject: 'Subdir Issue',
            startDate: 0,
            dueDate: 1,
            ratioDone: 0,
            statusId: 1,
            lockVersion: 0,
            editable: true,
            rowIndex: 0,
            hasChildren: false
        };

        useTaskStore.getState().setTasks([task]);

        render(<UiSidebar />);

        const subjectLink = screen.getByText('Subdir Issue');
        expect(subjectLink).toHaveAttribute('href', '/redmine/issues/321');

        fireEvent.click(subjectLink);

        await waitFor(() => {
            expect(useUIStore.getState().issueDialogUrl).toBe('/redmine/issues/321');
        });
    });

    it('selects the row when clicking empty space in the subject column', async () => {
        useUIStore.setState({ visibleColumns: ['subject'], columnSettings: buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['subject']) });

        useTaskStore.setState({
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 0,
                scale: 1,
                width: 800,
                height: 600,
                rowHeight: 32
            },
            groupByProject: false
        });

        const task: Task = {
            id: '322',
            subject: 'Selection target',
            startDate: 0,
            dueDate: 1,
            ratioDone: 0,
            statusId: 1,
            lockVersion: 0,
            editable: true,
            rowIndex: 0,
            hasChildren: false
        };

        useTaskStore.getState().setTasks([task]);

        render(<UiSidebar />);

        fireEvent.click(screen.getByTestId('cell-322-subject'));

        await waitFor(() => {
            expect(useTaskStore.getState().selectedTaskId).toBe('322');
        });
        expect(useUIStore.getState().issueDialogUrl).toBeNull();
        expect(screen.getByTestId('task-row-322')).toHaveClass('is-selected');
    });

    it('supports ctrl-click and shift-click multi-selection in sidebar', async () => {
        const t1: Task = { id: '101', subject: 'Task 1', ratioDone: 0, statusId: 1, lockVersion: 0, editable: true, rowIndex: 0, hasChildren: false };
        const t2: Task = { id: '102', subject: 'Task 2', ratioDone: 0, statusId: 1, lockVersion: 0, editable: true, rowIndex: 1, hasChildren: false };
        useTaskStore.setState({
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 0,
                scale: 1,
                width: 800,
                height: 600,
                rowHeight: 32
            },
            groupByProject: false,
            selectedTaskId: null,
            selectedTaskIds: []
        });
        useTaskStore.getState().setTasks([t1, t2]);

        render(<UiSidebar />);

        fireEvent.click(screen.getByTestId('task-row-101'));
        expect(useTaskStore.getState().selectedTaskIds).toEqual(['101']);

        fireEvent.click(screen.getByTestId('task-row-102'), { ctrlKey: true });
        expect(useTaskStore.getState().selectedTaskIds).toEqual(['101', '102']);
        expect(screen.getByTestId('task-row-101')).toHaveClass('is-selected');
        expect(screen.getByTestId('task-row-102')).toHaveClass('is-selected');
    });

    it('Shift+click range selection selects tasks without calling scrollToTask, while single click calls scrollToTask', async () => {
        const scrollToTaskSpy = vi.fn();
        useTaskStore.setState({ scrollToTask: scrollToTaskSpy });

        const t1: Task = { id: '101', subject: 'Task 1', ratioDone: 0, statusId: 1, lockVersion: 0, editable: true, rowIndex: 0, hasChildren: false };
        const t2: Task = { id: '102', subject: 'Task 2', ratioDone: 0, statusId: 1, lockVersion: 0, editable: true, rowIndex: 1, hasChildren: false };
        const t3: Task = { id: '103', subject: 'Task 3', ratioDone: 0, statusId: 1, lockVersion: 0, editable: true, rowIndex: 2, hasChildren: false };
        useTaskStore.setState({
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 0,
                scale: 1,
                width: 800,
                height: 600,
                rowHeight: 32
            },
            groupByProject: false,
            selectedTaskId: null,
            selectedTaskIds: []
        });
        useTaskStore.getState().setTasks([t1, t2, t3]);

        render(<UiSidebar />);

        // Single click on row 101 triggers selectTask and scrollToTask
        fireEvent.click(screen.getByTestId('task-row-101'));
        await waitFor(() => {
            expect(useTaskStore.getState().selectedTaskIds).toEqual(['101']);
        });
        expect(scrollToTaskSpy).toHaveBeenCalledTimes(1);
        expect(scrollToTaskSpy).toHaveBeenCalledWith('101');

        scrollToTaskSpy.mockClear();

        // Shift+click on row 103 selects range without triggering scrollToTask
        fireEvent.click(screen.getByTestId('task-row-103'), { shiftKey: true });
        await waitFor(() => {
            expect(useTaskStore.getState().selectedTaskIds).toEqual(['101', '102', '103']);
        });
        expect(scrollToTaskSpy).not.toHaveBeenCalled();

        // Ctrl+click on row 102 toggles selection without triggering scrollToTask
        fireEvent.click(screen.getByTestId('task-row-102'), { ctrlKey: true });
        await waitFor(() => {
            expect(useTaskStore.getState().selectedTaskIds).toEqual(['101', '103']);
        });
        expect(scrollToTaskSpy).not.toHaveBeenCalled();
    });

    it('renders notification column for unscheduled tasks when enabled in visibleColumns', () => {
        useUIStore.setState({ visibleColumns: ['notification', 'subject'], columnSettings: buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['notification', 'subject']) });

        useTaskStore.setState({
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 0,
                scale: 1,
                width: 800,
                height: 600,
                rowHeight: 32
            },
            groupByProject: false
        });

        const task: Task = {
            id: '901',
            subject: 'Unscheduled task',
            ratioDone: 0,
            statusId: 1,
            lockVersion: 0,
            editable: true,
            rowIndex: 0,
            hasChildren: false
        };

        useTaskStore.getState().setTasks([task]);
        useTaskStore.setState({
            schedulingStates: {
                '901': {
                    state: 'unscheduled',
                    message: 'This task has no dates and is excluded from auto scheduling.'
                }
            }
        });

        render(<UiSidebar />);

        expect(screen.getByTestId('sidebar-header-notification')).toBeInTheDocument();
        expect(screen.getByTestId('sidebar-header-notification')).toHaveStyle({ justifyContent: 'center' });
        expectNotificationSprite('task-notification-badge-unscheduled-901');
        expect(screen.getByTestId('cell-901-notification')).toHaveStyle({ justifyContent: 'center' });
        expect(screen.getByTestId('task-notification-badge-unscheduled-901')).toHaveStyle({
            width: '14px',
            height: '14px'
        });
        expect(screen.queryByTestId('task-scheduling-badge-901')).not.toBeInTheDocument();
    });

    it('hides notification column when it is not enabled in visibleColumns', () => {
        useUIStore.setState({ visibleColumns: ['subject'], columnSettings: buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['subject']) });

        useTaskStore.setState({
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 0,
                scale: 1,
                width: 800,
                height: 600,
                rowHeight: 32
            },
            groupByProject: false
        });

        const task: Task = {
            id: '902',
            subject: 'Conflicted task',
            startDate: 0,
            dueDate: 1,
            ratioDone: 0,
            statusId: 1,
            lockVersion: 0,
            editable: true,
            rowIndex: 0,
            hasChildren: false
        };

        useTaskStore.getState().setTasks([task]);
        useTaskStore.setState({
            schedulingStates: {
                '902': {
                    state: 'conflicted',
                    message: 'This task violates a scheduling dependency.'
                }
            }
        });

        render(<UiSidebar />);

        expect(screen.queryByTestId('sidebar-header-notification')).not.toBeInTheDocument();
        expect(screen.queryByTestId('task-notification-badge-conflicted-902')).not.toBeInTheDocument();
    });

    it('shows conflicted scheduling warnings in the dedicated notification column when enabled', () => {
        useUIStore.setState({ visibleColumns: ['notification', 'subject'], columnSettings: buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['notification', 'subject']) });

        useTaskStore.setState({
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 0,
                scale: 1,
                width: 800,
                height: 600,
                rowHeight: 32
            },
            groupByProject: false
        });

        const task: Task = {
            id: '903',
            subject: 'Conflicted task visible',
            startDate: 0,
            dueDate: 1,
            ratioDone: 0,
            statusId: 1,
            lockVersion: 0,
            editable: true,
            rowIndex: 0,
            hasChildren: false
        };

        useTaskStore.getState().setTasks([task]);
        useTaskStore.setState({
            schedulingStates: {
                '903': {
                    state: 'conflicted',
                    message: 'This task violates a scheduling dependency.'
                }
            }
        });

        render(<UiSidebar />);

        expectNotificationSprite('task-notification-badge-conflicted-903');
        expect(screen.getByTestId('task-notification-badge-conflicted-903')).toHaveAttribute(
            'data-tooltip',
            'This task violates a scheduling dependency.'
        );
    });

    it('shows critical path badge in the notification column when there is no scheduling warning', () => {
        useUIStore.setState({ visibleColumns: ['notification', 'subject'], columnSettings: buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['notification', 'subject']) });

        useTaskStore.setState({
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 0,
                scale: 1,
                width: 800,
                height: 600,
                rowHeight: 32
            },
            groupByProject: false
        });

        const task: Task = {
            id: '904',
            subject: 'Critical path task',
            startDate: 0,
            dueDate: 1,
            ratioDone: 0,
            statusId: 1,
            lockVersion: 0,
            editable: true,
            rowIndex: 0,
            hasChildren: false
        };

        useTaskStore.getState().setTasks([task]);
        useTaskStore.setState({
            schedulingStates: {},
            criticalPathMetrics: {
                '904': {
                    taskId: '904',
                    durationDays: 1,
                    es: 0,
                    ef: 1,
                    ls: 0,
                    lf: 1,
                    totalSlackDays: 0,
                    critical: true
                }
            }
        });

        render(<UiSidebar />);

        expectNotificationSprite('task-notification-badge-critical-904');
        expect(screen.getByTestId('task-notification-badge-critical-904')).toHaveAttribute(
            'data-tooltip',
            'Critical path task. Total slack: 0 working day(s).'
        );
    });

    it('allows inline edit for custom field when setting is enabled', async () => {
        const taskId = '201';
        const customFieldId = 10;

        window.RedmineCanvasGantt = {
            projectId: 1,
            apiBase: '/projects/1/canvas_gantt',
            redmineBase: '',
            authToken: 'token',
            apiKey: 'key',
            i18n: { button_edit: 'Edit', label_yes: 'Yes', label_no: 'No', label_custom_field_plural: 'Custom fields' },
            settings: { inline_edit_custom_fields: '1' }
        };

        useUIStore.setState({ visibleColumns: ['id', `cf:${customFieldId}`], columnSettings: buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['id', `cf:${customFieldId}`]) });
        useTaskStore.setState({
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 0,
                scale: 1,
                width: 800,
                height: 600,
                rowHeight: 32
            },
            groupByProject: false,
            selectedTaskId: null,
            customFields: [{
                id: customFieldId,
                name: 'Client Code',
                fieldFormat: 'string',
                isRequired: false
            }]
        });
        useEditMetaStore.setState({
            metaByTaskId: {
                [taskId]: {
                    task: { id: taskId, subject: 'CF task', assignedToId: null, statusId: 1, doneRatio: 0, dueDate: '2025-01-01', startDate: '2025-01-01', priorityId: 1, categoryId: null, estimatedHours: null, projectId: 1, trackerId: 1, fixedVersionId: null, lockVersion: 1 },
                    editable: { subject: true, assignedToId: true, statusId: true, doneRatio: true, dueDate: true, startDate: true, priorityId: true, categoryId: true, estimatedHours: true, projectId: true, trackerId: true, fixedVersionId: true, customFieldValues: true },
                    options: {
                        statuses: [{ id: 1, name: 'New' }],
                        assignees: [],
                        priorities: [],
                        categories: [],
                        projects: [],
                        trackers: [],
                        versions: [],
                        customFields: [{ id: customFieldId, name: 'Client Code', fieldFormat: 'string', isRequired: false }]
                    },
                    customFieldValues: { [String(customFieldId)]: 'A-001' }
                }
            },
            loadingByTaskId: {},
            error: null
        });

        const task: Task = {
            id: taskId,
            subject: 'CF task',
            startDate: parseDateOnly('2025-01-01')!,
            dueDate: parseDateOnly('2025-01-05')!,
            ratioDone: 0,
            statusId: 1,
            lockVersion: 1,
            editable: true,
            rowIndex: 0,
            hasChildren: false,
            customFieldValues: { [String(customFieldId)]: 'A-001' }
        };
        useTaskStore.getState().setTasks([task]);

        render(<UiSidebar />);

        const cell = await screen.findByTestId(`cell-${taskId}-cf:${customFieldId}`);
        fireEvent.doubleClick(cell);

        await waitFor(() => {
            expect(document.querySelector('input[type="text"]')).toBeTruthy();
        });
    });

    it('prevents inline edit for custom field when setting is disabled', async () => {
        const taskId = '202';
        const customFieldId = 10;

        window.RedmineCanvasGantt = {
            projectId: 1,
            apiBase: '/projects/1/canvas_gantt',
            redmineBase: '',
            authToken: 'token',
            apiKey: 'key',
            i18n: { button_edit: 'Edit', label_yes: 'Yes', label_no: 'No', label_custom_field_plural: 'Custom fields' },
            settings: { inline_edit_custom_fields: '0' }
        };

        useUIStore.setState({ visibleColumns: ['id', `cf:${customFieldId}`], columnSettings: buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['id', `cf:${customFieldId}`]) });
        useTaskStore.setState({
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 0,
                scale: 1,
                width: 800,
                height: 600,
                rowHeight: 32
            },
            groupByProject: false,
            selectedTaskId: null,
            customFields: [{
                id: customFieldId,
                name: 'Client Code',
                fieldFormat: 'string',
                isRequired: false
            }]
        });
        useEditMetaStore.setState({
            metaByTaskId: {
                [taskId]: {
                    task: { id: taskId, subject: 'CF task', assignedToId: null, statusId: 1, doneRatio: 0, dueDate: '2025-01-01', startDate: '2025-01-01', priorityId: 1, categoryId: null, estimatedHours: null, projectId: 1, trackerId: 1, fixedVersionId: null, lockVersion: 1 },
                    editable: { subject: true, assignedToId: true, statusId: true, doneRatio: true, dueDate: true, startDate: true, priorityId: true, categoryId: true, estimatedHours: true, projectId: true, trackerId: true, fixedVersionId: true, customFieldValues: true },
                    options: {
                        statuses: [{ id: 1, name: 'New' }],
                        assignees: [],
                        priorities: [],
                        categories: [],
                        projects: [],
                        trackers: [],
                        versions: [],
                        customFields: [{ id: customFieldId, name: 'Client Code', fieldFormat: 'string', isRequired: false }]
                    },
                    customFieldValues: { [String(customFieldId)]: 'A-001' }
                }
            },
            loadingByTaskId: {},
            error: null
        });

        const task: Task = {
            id: taskId,
            subject: 'CF task',
            startDate: parseDateOnly('2025-01-01')!,
            dueDate: parseDateOnly('2025-01-05')!,
            ratioDone: 0,
            statusId: 1,
            lockVersion: 1,
            editable: true,
            rowIndex: 0,
            hasChildren: false,
            customFieldValues: { [String(customFieldId)]: 'A-001' }
        };
        useTaskStore.getState().setTasks([task]);

        render(<UiSidebar />);

        const cell = await screen.findByTestId(`cell-${taskId}-cf:${customFieldId}`);
        fireEvent.doubleClick(cell);

        await waitFor(() => {
            expect(document.querySelector('input[type="text"]')).toBeNull();
        });
    });

    it('sizes status inline edit control from row height', async () => {
        const taskId = '301';

        window.RedmineCanvasGantt = {
            projectId: 1,
            apiBase: '/projects/1/canvas_gantt',
            redmineBase: '',
            authToken: 'token',
            apiKey: 'key',
            i18n: {
                button_edit: 'Edit',
                field_status: 'Status',
                label_loading: 'Loading...'
            },
            settings: { inline_edit_status: '1' }
        };

        useUIStore.setState({ visibleColumns: ['id', 'status'], columnSettings: buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['id', 'status']), activeInlineEdit: null });
        useTaskStore.setState({
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 0,
                scale: 1,
                width: 800,
                height: 600,
                rowHeight: 20
            },
            groupByProject: false,
            selectedTaskId: null,
            customFields: []
        });
        useEditMetaStore.setState({
            metaByTaskId: {
                [taskId]: {
                    task: {
                        id: taskId,
                        subject: 'Compact row task',
                        assignedToId: null,
                        statusId: 1,
                        doneRatio: 0,
                        dueDate: '2025-01-01',
                        startDate: '2025-01-01',
                        priorityId: 1,
                        categoryId: null,
                        estimatedHours: null,
                        projectId: 1,
                        trackerId: 1,
                        fixedVersionId: null,
                        lockVersion: 1
                    },
                    editable: {
                        subject: true,
                        assignedToId: true,
                        statusId: true,
                        doneRatio: true,
                        dueDate: true,
                        startDate: true,
                        priorityId: true,
                        categoryId: true,
                        estimatedHours: true,
                        projectId: true,
                        trackerId: true,
                        fixedVersionId: true,
                        customFieldValues: true
                    },
                    options: {
                        statuses: [{ id: 1, name: 'New' }, { id: 2, name: 'Closed' }],
                        assignees: [],
                        priorities: [],
                        categories: [],
                        projects: [],
                        trackers: [],
                        versions: [],
                        customFields: []
                    },
                    customFieldValues: {}
                }
            },
            loadingByTaskId: {},
            error: null
        });

        const task: Task = {
            id: taskId,
            subject: 'Compact row task',
            startDate: parseDateOnly('2025-01-01')!,
            dueDate: parseDateOnly('2025-01-05')!,
            ratioDone: 0,
            statusId: 1,
            lockVersion: 1,
            editable: true,
            rowIndex: 0,
            hasChildren: false
        };
        useTaskStore.getState().setTasks([task]);

        render(<UiSidebar />);

        const cell = await screen.findByTestId(`cell-${taskId}-status`);
        fireEvent.doubleClick(cell);

        const select = await screen.findByRole('combobox');
        expect(select).toHaveStyle({ height: '20px', padding: '0 24px 0 8px' });
    });

    it('uses 0.5-step numeric input for estimated hours inline edit', async () => {
        const taskId = '302';

        window.RedmineCanvasGantt = {
            projectId: 1,
            apiBase: '/projects/1/canvas_gantt',
            redmineBase: '',
            authToken: 'token',
            apiKey: 'key',
            i18n: {
                button_edit: 'Edit',
                field_estimated_hours: 'Estimated Time'
            },
            settings: { inline_edit_estimated_hours: '1' }
        };

        useUIStore.setState({ visibleColumns: ['id', 'estimatedHours'], columnSettings: buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['id', 'estimatedHours']), activeInlineEdit: null });
        useTaskStore.setState({
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 0,
                scale: 1,
                width: 800,
                height: 600,
                rowHeight: 24
            },
            groupByProject: false,
            selectedTaskId: null,
            customFields: []
        });
        useEditMetaStore.setState({
            metaByTaskId: {
                [taskId]: {
                    task: {
                        id: taskId,
                        subject: 'Estimated hours task',
                        assignedToId: null,
                        statusId: 1,
                        doneRatio: 0,
                        dueDate: '2025-01-01',
                        startDate: '2025-01-01',
                        priorityId: 1,
                        categoryId: null,
                        estimatedHours: 1.5,
                        projectId: 1,
                        trackerId: 1,
                        fixedVersionId: null,
                        lockVersion: 1
                    },
                    editable: {
                        subject: true,
                        assignedToId: true,
                        statusId: true,
                        doneRatio: true,
                        dueDate: true,
                        startDate: true,
                        priorityId: true,
                        categoryId: true,
                        estimatedHours: true,
                        projectId: true,
                        trackerId: true,
                        fixedVersionId: true,
                        customFieldValues: true
                    },
                    options: {
                        statuses: [],
                        assignees: [],
                        priorities: [],
                        categories: [],
                        projects: [],
                        trackers: [],
                        versions: [],
                        customFields: []
                    },
                    customFieldValues: {}
                }
            },
            loadingByTaskId: {},
            error: null
        });

        const task: Task = {
            id: taskId,
            subject: 'Estimated hours task',
            startDate: parseDateOnly('2025-01-01')!,
            dueDate: parseDateOnly('2025-01-05')!,
            ratioDone: 0,
            statusId: 1,
            estimatedHours: 1.5,
            lockVersion: 1,
            editable: true,
            rowIndex: 0,
            hasChildren: false
        };
        useTaskStore.getState().setTasks([task]);

        render(<UiSidebar />);

        const cell = await screen.findByTestId(`cell-${taskId}-estimatedHours`);
        fireEvent.doubleClick(cell);

        const input = await screen.findByRole('spinbutton');
        expect(input).toHaveAttribute('step', '0.5');
        expect(input).toHaveAttribute('min', '0');
        expect(screen.getByText('h')).toBeInTheDocument();
        expect(screen.queryByText('%')).not.toBeInTheDocument();
    });

    it('auto-scrolls from row dragover near the body edge and keeps the child highlight', async () => {
        const { callbacks } = stubAnimationFrames();
        const realUpdateViewport = useTaskStore.getState().updateViewport;
        const updateViewportSpy = vi.fn((updates: Parameters<typeof realUpdateViewport>[0]) => {
            realUpdateViewport(updates);
        });

        useUIStore.setState({ visibleColumns: ['subject'], columnSettings: buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['subject']) });
        useTaskStore.setState({
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 0,
                scale: 1,
                width: 800,
                height: 80,
                rowHeight: 32
            },
            groupByProject: false,
            updateViewport: updateViewportSpy
        });

        useTaskStore.getState().setTasks([
            {
                id: 'source',
                subject: 'Source',
                startDate: 0,
                dueDate: 1,
                ratioDone: 0,
                statusId: 1,
                lockVersion: 0,
                editable: true,
                rowIndex: 0,
                hasChildren: false
            },
            {
                id: 'target',
                subject: 'Target',
                startDate: 0,
                dueDate: 1,
                ratioDone: 0,
                statusId: 1,
                lockVersion: 0,
                editable: true,
                rowIndex: 1,
                hasChildren: false
            }
        ]);

        render(<UiSidebar />);

        const body = screen.getByTestId('sidebar-body');
        Object.defineProperty(body, 'getBoundingClientRect', {
            configurable: true,
            value: () => ({ top: 0, bottom: 200, left: 0, right: 300, width: 300, height: 200, x: 0, y: 0, toJSON: () => ({}) })
        });

        const sourceRow = screen.getByTestId('task-row-source');
        const targetRow = screen.getByTestId('task-row-target');
        const dataTransfer = createMockDataTransfer();

        await act(async () => {
            fireEvent(sourceRow, createDragEvent('dragStart', sourceRow, dataTransfer));
            fireEvent(targetRow, createDragEvent('dragOver', targetRow, dataTransfer, 198));
        });

        expect(targetRow).toHaveStyle({ backgroundColor: '#e6f4ea' });
        expect(updateViewportSpy).not.toHaveBeenCalled();

        await runNextAnimationFrame(callbacks);

        await waitFor(() => {
            expect(updateViewportSpy).toHaveBeenCalled();
            expect(useTaskStore.getState().viewport.scrollY).toBeGreaterThan(0);
        });
        expect(targetRow).toHaveStyle({ backgroundColor: '#e6f4ea' });
    });

    it('keeps the root drop highlight while auto-scrolling over the body background', async () => {
        const { callbacks } = stubAnimationFrames();
        const realUpdateViewport = useTaskStore.getState().updateViewport;
        const updateViewportSpy = vi.fn((updates: Parameters<typeof realUpdateViewport>[0]) => {
            realUpdateViewport(updates);
        });

        useUIStore.setState({ visibleColumns: ['subject'], columnSettings: buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['subject']) });
        useTaskStore.setState({
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 64,
                scale: 1,
                width: 800,
                height: 120,
                rowHeight: 32
            },
            groupByProject: false,
            updateViewport: updateViewportSpy
        });

        useTaskStore.getState().setTasks([
            {
                id: 'filler-1',
                subject: 'Filler 1',
                startDate: 0,
                dueDate: 1,
                ratioDone: 0,
                statusId: 1,
                lockVersion: 0,
                editable: true,
                rowIndex: 0,
                hasChildren: false
            },
            {
                id: 'filler-2',
                subject: 'Filler 2',
                startDate: 0,
                dueDate: 1,
                ratioDone: 0,
                statusId: 1,
                lockVersion: 0,
                editable: true,
                rowIndex: 1,
                hasChildren: false
            },
            {
                id: 'child',
                subject: 'Child task',
                startDate: 0,
                dueDate: 1,
                ratioDone: 0,
                statusId: 1,
                lockVersion: 0,
                editable: true,
                parentId: 'parent',
                rowIndex: 2,
                hasChildren: false
            }
        ]);

        render(<UiSidebar />);

        const body = screen.getByTestId('sidebar-body');
        Object.defineProperty(body, 'getBoundingClientRect', {
            configurable: true,
            value: () => ({ top: 0, bottom: 200, left: 0, right: 300, width: 300, height: 200, x: 0, y: 0, toJSON: () => ({}) })
        });

        const sourceRow = screen.getByTestId('task-row-child');
        const dataTransfer = createMockDataTransfer();

        await act(async () => {
            fireEvent(sourceRow, createDragEvent('dragStart', sourceRow, dataTransfer));
            fireEvent(body, createDragEvent('dragOver', body, dataTransfer, 2));
        });

        expect(body).toHaveStyle({ backgroundColor: '#fff8e1' });

        await runNextAnimationFrame(callbacks);

        await waitFor(() => {
            expect(updateViewportSpy).toHaveBeenCalled();
            expect(useTaskStore.getState().viewport.scrollY).toBeLessThan(64);
        });
        expect(body).toHaveStyle({ backgroundColor: '#fff8e1' });
    });

    it('stops the scheduled auto-scroll when dragging ends', async () => {
        const { callbacks, cancelAnimationFrame } = stubAnimationFrames();

        useUIStore.setState({ visibleColumns: ['subject'], columnSettings: buildColumnSettingsFromVisibleKeys(getColumnDefinitions(), ['subject']) });
        useTaskStore.setState({
            viewport: {
                startDate: 0,
                scrollX: 0,
                scrollY: 0,
                scale: 1,
                width: 800,
                height: 120,
                rowHeight: 32
            },
            groupByProject: false
        });

        useTaskStore.getState().setTasks([
            {
                id: 'source',
                subject: 'Source',
                startDate: 0,
                dueDate: 1,
                ratioDone: 0,
                statusId: 1,
                lockVersion: 0,
                editable: true,
                rowIndex: 0,
                hasChildren: false
            },
            {
                id: 'target',
                subject: 'Target',
                startDate: 0,
                dueDate: 1,
                ratioDone: 0,
                statusId: 1,
                lockVersion: 0,
                editable: true,
                rowIndex: 1,
                hasChildren: false
            }
        ]);

        render(<UiSidebar />);

        const body = screen.getByTestId('sidebar-body');
        Object.defineProperty(body, 'getBoundingClientRect', {
            configurable: true,
            value: () => ({ top: 0, bottom: 200, left: 0, right: 300, width: 300, height: 200, x: 0, y: 0, toJSON: () => ({}) })
        });

        const sourceRow = screen.getByTestId('task-row-source');
        const targetRow = screen.getByTestId('task-row-target');
        const dataTransfer = createMockDataTransfer();

        await act(async () => {
            fireEvent(sourceRow, createDragEvent('dragStart', sourceRow, dataTransfer));
            fireEvent(targetRow, createDragEvent('dragOver', targetRow, dataTransfer, 198));
        });
        await runNextAnimationFrame(callbacks);

        await act(async () => {
            fireEvent(sourceRow, createDragEvent('dragEnd', sourceRow, dataTransfer));
        });

        expect(cancelAnimationFrame).toHaveBeenCalled();
    });

    it('switches header button to Expand All when versions are collapsed and restores Collapse All on click', () => {
        window.RedmineCanvasGantt = {
            ...(window.RedmineCanvasGantt ?? {}),
            i18n: {
                ...(window.RedmineCanvasGantt?.i18n ?? {}),
                button_collapse_all: 'Collapse All',
                button_expand_all: 'Expand All'
            }
        } as typeof window.RedmineCanvasGantt;

        useTaskStore.setState({
            showVersions: true,
            groupByProject: false,
            groupByAssignee: false
        });
        useTaskStore.getState().setTasks([
            {
                id: 'parent-v1',
                subject: 'Parent V1',
                projectId: 'p1',
                projectName: 'P1',
                fixedVersionId: 'v1',
                fixedVersionName: 'v1.0',
                startDate: 0,
                dueDate: 1,
                ratioDone: 0,
                statusId: 1,
                lockVersion: 0,
                editable: true,
                rowIndex: 0,
                hasChildren: true
            },
            {
                id: 'child-v1',
                subject: 'Child V1',
                projectId: 'p1',
                projectName: 'P1',
                parentId: 'parent-v1',
                fixedVersionId: 'v1',
                fixedVersionName: 'v1.0',
                startDate: 0,
                dueDate: 1,
                ratioDone: 0,
                statusId: 1,
                lockVersion: 0,
                editable: true,
                rowIndex: 1,
                hasChildren: false
            }
        ]);

        render(<UiSidebar />);

        const collapseAllButton = screen.getByTitle('Collapse All');
        fireEvent.click(collapseAllButton);

        expect(screen.getByTitle('Expand All')).toBeInTheDocument();

        fireEvent.click(screen.getByTitle('Expand All'));
        expect(screen.getByTitle('Collapse All')).toBeInTheDocument();
    });

    it('shows Expand All on partial version collapse and ignores versionExpansion when showVersions is false', () => {
        window.RedmineCanvasGantt = {
            ...(window.RedmineCanvasGantt ?? {}),
            i18n: {
                ...(window.RedmineCanvasGantt?.i18n ?? {}),
                button_collapse_all: 'Collapse All',
                button_expand_all: 'Expand All'
            }
        } as typeof window.RedmineCanvasGantt;

        useTaskStore.setState({
            showVersions: true,
            groupByProject: false,
            groupByAssignee: false,
            versionExpansion: { v1: false, v2: true }
        });
        useTaskStore.getState().setTasks([
            {
                id: 't1',
                subject: 'Task 1',
                projectId: 'p1',
                projectName: 'P1',
                fixedVersionId: 'v1',
                fixedVersionName: 'v1.0',
                startDate: 0,
                dueDate: 1,
                ratioDone: 0,
                statusId: 1,
                lockVersion: 0,
                editable: true,
                rowIndex: 0,
                hasChildren: false
            },
            {
                id: 't2',
                subject: 'Task 2',
                projectId: 'p1',
                projectName: 'P1',
                fixedVersionId: 'v2',
                fixedVersionName: 'v2.0',
                startDate: 0,
                dueDate: 1,
                ratioDone: 0,
                statusId: 1,
                lockVersion: 0,
                editable: true,
                rowIndex: 1,
                hasChildren: false
            }
        ]);

        const { rerender } = render(<UiSidebar />);
        expect(screen.getByTitle('Expand All')).toBeInTheDocument();

        act(() => {
            useTaskStore.setState({ showVersions: false });
        });
        rerender(<UiSidebar />);
        expect(screen.getByTitle('Collapse All')).toBeInTheDocument();
    });
});
