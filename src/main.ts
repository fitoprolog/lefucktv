import { Engine, Scene, FreeCamera, HemisphericLight, Vector3, Mesh, MeshBuilder,
         StandardMaterial, VideoTexture, Texture, DynamicTexture, Color3,
         AbstractMesh, PointerEventTypes, PointerInfo } from '@babylonjs/core';
import '@babylonjs/core/Cameras/Inputs/freeCameraMouseInput';
import '@babylonjs/core/Cameras/Inputs/freeCameraKeyboardMoveInput';
import '@babylonjs/core/XR/webXRDefaultExperience';
import '@babylonjs/core/XR/features/WebXRHandTracking';
import '@babylonjs/core/Helpers/sceneHelpers';
import { WebXRDefaultExperience, WebXRFeatureName, WebXRState } from '@babylonjs/core';
import { AdvancedDynamicTexture, StackPanel, Button, TextBlock, Image, Grid, Control, Slider } from '@babylonjs/gui';

interface MediaFile {
  name: string;
  path: string;
  full_path: string;
  size: number;
  type: 'image' | 'video';
  mime_type: string;
  modified: number;
  thumbnail_url?: string;
}

interface ServerResponse {
  success: boolean;
  files?: MediaFile[];
  count?: number;
  error?: string;
}

class MediaBrowser3D {
  private canvas: HTMLCanvasElement;
  private engine: Engine;
  private scene: Scene;
  private camera!: FreeCamera;
  private xr: WebXRDefaultExperience | null = null;

  private currentFiles: MediaFile[] = [];
  private currentIndex: number = 0;
  private currentMediaMesh: Mesh | null = null;
  private currentVideoTexture: VideoTexture | null = null;

  // UI Elements
  private guiTexture!: AdvancedDynamicTexture;
  private thumbnailGrid!: Grid;
  private errorText!: TextBlock;
  private uiVisible: boolean = true;

  // Floating UI Panel
  private uiPanel: Mesh | null = null;
  private uiPanelTexture: AdvancedDynamicTexture | null = null;

  // VR Tablet
  private vrTablet: Mesh | null = null;
  private vrTabletTexture: AdvancedDynamicTexture | null = null;

  // Video controls
  private loopStartTime: number = 0;
  private loopEndTime: number = 0;
  private loopEnabled: boolean = true;
  private loopMode: 'normal' | 'pingpong' = 'normal'; // normal or ping-pong mode
  private loopDirection: 'forward' | 'backward' = 'forward'; // current direction for ping-pong
  private audioUnlocked: boolean = false;

  constructor() {
    this.canvas = document.getElementById('renderCanvas') as HTMLCanvasElement;
    this.engine = new Engine(this.canvas, true, { preserveDrawingBuffer: true, stencil: true });
    this.scene = new Scene(this.engine);

    this.init();
  }

  private async init() {
    this.setupScene();
    this.setupCamera();
    this.setupLighting();
    this.setupGUI();
    this.createFloatingUIPanel();
    this.setupEventHandlers();

    await this.setupWebXR();
    await this.loadFiles();

    this.engine.runRenderLoop(() => {
      this.scene.render();
    });

    window.addEventListener('resize', () => {
      this.engine.resize();
    });
  }

  private setupScene() {
    this.scene.createDefaultSkybox(undefined, true, 100, 0.3);
  }

  private setupCamera() {
    this.camera = new FreeCamera('camera', new Vector3(2, 1.6, -1.5), this.scene);
    this.camera.setTarget(new Vector3(2, 1.6, 0)); // Point directly at the media plane position
    this.camera.attachControl(this.canvas, true);
    this.camera.speed = 0.1;
  }

  private setupLighting() {
    const light = new HemisphericLight('light', new Vector3(0, 1, 0), this.scene);
    light.intensity = 0.7;
  }

  private setupGUI() {
    this.guiTexture = AdvancedDynamicTexture.CreateFullscreenUI('GUI');
    this.createErrorDisplay();
    // Keep the old GUI for desktop fallback
    this.createThumbnailGrid();
  }

  private createFloatingUIPanel() {
    // Create UI panel mesh
    this.uiPanel = MeshBuilder.CreatePlane('uiPanel', {
      width: 2,
      height: 3
    }, this.scene);

    // Position to the left of the media display
    this.uiPanel.position = new Vector3(-1.5, 1.6, 0);

    // Create GUI texture for the panel
    this.uiPanelTexture = AdvancedDynamicTexture.CreateForMesh(this.uiPanel, 1024, 1536, false);

    // Make it draggable
    //this.setupUIPanelDragging();

    // Create the UI content
    this.setupFloatingUI();
  }

  private setupFloatingUI() {
    if (!this.uiPanelTexture) return;

    // Main container
    const mainGrid = new Grid();
    mainGrid.background = "rgba(0, 0, 0, 0.85)";
    this.uiPanelTexture.addControl(mainGrid);

    // Rows: title, controls, file list
    mainGrid.addRowDefinition(60, true);   // Title
    mainGrid.addRowDefinition(200, true);  // Controls
    mainGrid.addRowDefinition(1);          // File list

    // Title
    const title = new TextBlock();
    title.text = "Media Browser";
    title.color = "white";
    title.fontSize = "32px";
    title.height = "60px";
    mainGrid.addControl(title, 0, 0);

    // Controls section
    const controlsPanel = new StackPanel();
    controlsPanel.isVertical = true;
    controlsPanel.spacing = 10;
    controlsPanel.paddingTop = "20px";

    // Current file display
    const currentFileText = new TextBlock();
    currentFileText.name = "currentFileText";
    currentFileText.text = "No file selected";
    currentFileText.color = "#00ff00";
    currentFileText.fontSize = "24px";
    currentFileText.height = "40px";
    currentFileText.textWrapping = true;
    controlsPanel.addControl(currentFileText);

    // Navigation buttons
    const navPanel = new StackPanel();
    navPanel.isVertical = false;
    navPanel.spacing = 20;

    const prevBtn = Button.CreateSimpleButton("prevBtn", "◄ Previous");
    prevBtn.widthInPixels = 200;
    prevBtn.heightInPixels = 50;
    prevBtn.color = "white";
    prevBtn.background = "#444";
    prevBtn.onPointerUpObservable.add(() => this.previousFile());

    const nextBtn = Button.CreateSimpleButton("nextBtn", "Next ►");
    nextBtn.widthInPixels = 200;
    nextBtn.heightInPixels = 50;
    nextBtn.color = "white";
    nextBtn.background = "#444";
    nextBtn.onPointerUpObservable.add(() => this.nextFile());

    navPanel.addControl(prevBtn);
    navPanel.addControl(nextBtn);
    controlsPanel.addControl(navPanel);

    // Video controls
    const playBtn = Button.CreateSimpleButton("playBtn", "⏸️ Pause");
    playBtn.widthInPixels = 200;
    playBtn.heightInPixels = 50;
    playBtn.color = "white";
    playBtn.background = "#28a745";
    playBtn.onPointerUpObservable.add(() => this.togglePlayPause());
    controlsPanel.addControl(playBtn);

    // Video loop controls
    const loopControlsPanel = new StackPanel();
    loopControlsPanel.isVertical = false;
    loopControlsPanel.spacing = 10;

    const setLoopStartBtn = Button.CreateSimpleButton("setLoopStartBtn", "🔄 Start");
    setLoopStartBtn.widthInPixels = 95;
    setLoopStartBtn.heightInPixels = 40;
    setLoopStartBtn.color = "white";
    setLoopStartBtn.background = "#ffc107";
    setLoopStartBtn.onPointerUpObservable.add(() => this.setLoopStart());

    const setLoopEndBtn = Button.CreateSimpleButton("setLoopEndBtn", "🔄 End");
    setLoopEndBtn.widthInPixels = 95;
    setLoopEndBtn.heightInPixels = 40;
    setLoopEndBtn.color = "white";
    setLoopEndBtn.background = "#ffc107";
    setLoopEndBtn.onPointerUpObservable.add(() => this.setLoopEnd());

    loopControlsPanel.addControl(setLoopStartBtn);
    loopControlsPanel.addControl(setLoopEndBtn);
    controlsPanel.addControl(loopControlsPanel);

    // Ping-pong toggle
    const pingPongBtn = Button.CreateSimpleButton("pingPongBtn", "🏓 Ping-Pong: OFF");
    pingPongBtn.widthInPixels = 200;
    pingPongBtn.heightInPixels = 40;
    pingPongBtn.color = "white";
    pingPongBtn.background = "#6c757d";
    pingPongBtn.onPointerUpObservable.add(() => {
      this.toggleLoopMode();
      this.updatePingPongButton();
    });
    controlsPanel.addControl(pingPongBtn);

    // Refresh button
    const refreshBtn = Button.CreateSimpleButton("refreshBtn", "🔄 Refresh");
    refreshBtn.widthInPixels = 200;
    refreshBtn.heightInPixels = 50;
    refreshBtn.color = "white";
    refreshBtn.background = "#007bff";
    refreshBtn.onPointerUpObservable.add(() => this.refreshFiles());
    controlsPanel.addControl(refreshBtn);

    mainGrid.addControl(controlsPanel, 1, 0);

    // File list area with scroll viewer
    const scrollViewer = new ScrollViewer();
    scrollViewer.thickness = 0;
    scrollViewer.color = "transparent";
    scrollViewer.background = "rgba(0, 0, 0, 0.3)";
    scrollViewer.paddingTop = "10px";
    scrollViewer.paddingBottom = "10px";
    scrollViewer.paddingLeft = "10px";
    scrollViewer.paddingRight = "10px";

    // File list container
    const fileListContainer = new StackPanel();
    fileListContainer.name = "fileListContainer";
    fileListContainer.isVertical = true;
    fileListContainer.spacing = 5;
    scrollViewer.addControl(fileListContainer);

    mainGrid.addControl(scrollViewer, 2, 0);

    // Make panel interactive
    this.uiPanel!.isPickable = true;
    this.uiPanelTexture.isForeground = false;

    // Load files initially
    this.loadFiles();
  }

  private setupUIPanelDragging() {
    if (!this.uiPanel) return;

    let isDragging = false;
    let dragStartPosition: Vector3;
    let initialPanelPosition: Vector3;

    this.scene.onPointerObservable.add((pointerInfo: PointerInfo) => {
      if (pointerInfo.type === PointerEventTypes.POINTERDOWN) {
        const pickResult = pointerInfo.pickInfo;
        if (pickResult?.hit && pickResult.pickedMesh === this.uiPanel) {
          isDragging = true;
          dragStartPosition = pickResult.pickedPoint!.clone();
          initialPanelPosition = this.uiPanel!.position.clone();
        }
      }

      if (pointerInfo.type === PointerEventTypes.POINTERMOVE && isDragging && this.uiPanel) {
        const pickResult = pointerInfo.pickInfo;
        if (pickResult?.hit) {
          const deltaPosition = pickResult.pickedPoint!.subtract(dragStartPosition);
          const constrainedDelta = new Vector3(deltaPosition.x, deltaPosition.y, 0);
          this.uiPanel.position = initialPanelPosition.add(constrainedDelta);
        }
      }

      if (pointerInfo.type === PointerEventTypes.POINTERUP) {
        isDragging = false;
      }
    });
  }

  private createErrorDisplay() {
    this.errorText = new TextBlock();
    this.errorText.text = "Loading...";
    this.errorText.color = "red";
    this.errorText.fontSize = "16px";
    this.errorText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
    this.errorText.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    this.errorText.top = "20px";
    this.errorText.left = "-20px";
    this.errorText.widthInPixels = 300;
    this.errorText.heightInPixels = 100;
    this.errorText.textWrapping = true;
    this.guiTexture.addControl(this.errorText);
  }

  private showError(message: string) {
    this.errorText.text = message;
    this.errorText.color = "red";
  }

  private showSuccess(message: string) {
    this.errorText.text = message;
    this.errorText.color = "green";
  }

  private async setupWebXR() {
    try {
      this.xr = await this.scene.createDefaultXRExperienceAsync({
        floorMeshes: [],
        disableDefaultUI: false,
        uiOptions: {
          sessionMode: 'immersive-vr'
        }
      });

      if (this.xr) {
        // Enable hand tracking if supported
        const featuresManager = this.xr.baseExperience?.featuresManager;
        featuresManager?.enableFeature(WebXRFeatureName.HAND_TRACKING, 'latest');

        // Setup VR button
        const vrBtn = document.getElementById('vrBtn');
        if (vrBtn) {
          vrBtn.addEventListener('click', async () => {
            if (this.xr && this.xr.baseExperience) {
              try {
                await this.xr.baseExperience.enterXRAsync('immersive-vr', 'local-floor');
              } catch (error) {
                console.error('Failed to enter VR:', error);
              }
            }
          });
        }

        // Handle VR state changes
        this.xr.baseExperience.onStateChangedObservable.add((state) => {
          if (state === WebXRState.IN_XR) {
            this.onEnterVR();
          } else if (state === WebXRState.NOT_IN_XR) {
            this.onExitVR();
          }
        });

        // Setup VR-specific interactions
        this.setupVRInteractions();

        // Setup controller-based UI attachment
        this.setupControllerUI();
      }
    } catch (error) {
      console.warn('WebXR not available:', error);
      // Hide VR button if WebXR is not supported
      const vrBtn = document.getElementById('vrBtn');
      if (vrBtn) {
        vrBtn.style.display = 'none';
      }
    }
  }

  private onEnterVR() {
    this.showSuccess("Entered VR - Creating tablet");

    // Hide the fullscreen UI
    this.guiTexture.rootContainer.isVisible = false;

    // Simply create tablet in world space
    this.createSimpleVRTablet();
  }

  private onExitVR() {
    this.showSuccess("Exited VR - UI Reset");

    // Show fullscreen UI again
    this.guiTexture.rootContainer.isVisible = true;

    // Dispose VR tablet
    this.disposeVRTablet();

    // Reset error text position
    this.errorText.left = "-20px";
    this.errorText.top = "20px";
  }

  private disposeVRTablet() {
    if (this.vrTablet) {
      console.log('[VR] Disposing VR tablet...');
      this.vrTablet.parent = null; // Unparent from controller
      this.vrTablet.dispose();
      this.vrTablet = null;
    }
    if (this.vrTabletTexture) {
      this.vrTabletTexture.dispose();
      this.vrTabletTexture = null;
    }
  }

  private setupControllerUI() {
    if (!this.xr || !this.xr.input) return;

    // Use the CORRECT pattern from your reference
    this.xr.input.onControllerAddedObservable.add((controller) => {
      if (controller.inputSource.handedness === 'left') {
        controller.onMotionControllerInitObservable.add((motionController) => {
          const grip = motionController.rootMesh;
          if (grip) {
            this.createWristTablet(grip);
          }
        });
      }
    });
  }

  private createWristTablet(grip: AbstractMesh) {
    if (this.vrTablet) return;

    // 1. Create UI surface (tablet/panel) - EXACTLY like the reference
    this.vrTablet = MeshBuilder.CreatePlane("uiPlane", { width: 0.25, height: 0.15 }, this.scene);

    // 2. The GUI is rendered into a texture - EXACTLY like the reference
    this.vrTabletTexture = AdvancedDynamicTexture.CreateForMesh(this.vrTablet, 1024, 512, false);

    // 3. Build UI using Babylon GUI controls
    const panel = new StackPanel();
    this.vrTabletTexture.addControl(panel);

    // Background
    panel.background = "#222";
    panel.alpha = 0.9;

    // Title
    const title = new TextBlock();
    title.text = "VR Media Control";
    title.height = "40px";
    title.color = "white";
    title.fontSize = "20px";
    panel.addControl(title);

    // Current file
    const fileText = new TextBlock();
    fileText.text = this.currentFiles.length > 0 ? this.currentFiles[this.currentIndex].name : "No file";
    fileText.height = "30px";
    fileText.color = "#00ff00";
    fileText.fontSize = "14px";
    panel.addControl(fileText);

    // Controls
    const prevBtn = Button.CreateSimpleButton("prevBtn", "◄ Prev");
    prevBtn.height = "40px";
    prevBtn.color = "white";
    prevBtn.background = "#444";
    prevBtn.onPointerUpObservable.add(() => this.previousFile());
    panel.addControl(prevBtn);

    const nextBtn = Button.CreateSimpleButton("nextBtn", "Next ►");
    nextBtn.height = "40px";
    nextBtn.color = "white";
    nextBtn.background = "#444";
    nextBtn.onPointerUpObservable.add(() => this.nextFile());
    panel.addControl(nextBtn);

    // 4. Attach to hand - EXACTLY like the reference
    this.vrTablet.parent = grip;
    this.vrTablet.position.set(0, 0.05, 0.12); // offset from hand

    // 5. Interaction setup - EXACTLY like the reference
    this.vrTablet.isPickable = true;
    this.vrTabletTexture.isForeground = false;

    this.showSuccess("Wrist tablet attached!");
  }

  private createSimpleVRTablet() {
    if (this.vrTablet) return;

    // Create tablet mesh in world space
    this.vrTablet = MeshBuilder.CreatePlane('vrTablet', {
      width: 0.4,
      height: 0.6
    }, this.scene);

    // Position tablet to the left of the user at hand level
    this.vrTablet.position = new Vector3(-0.8, 1.4, -1.5);
    this.vrTablet.rotation.y = Math.PI / 4; // Angle toward user

    // Create tablet material
    this.setupTabletMaterial();
  }

  private setupTabletMaterial() {
    if (!this.vrTablet) return;

    const material = new StandardMaterial('tabletMat', this.scene);

    // Create a simple texture with UI info
    const dynamicTexture = new DynamicTexture('tabletTexture', { width: 512, height: 512 }, this.scene);
    const context = dynamicTexture.getContext() as CanvasRenderingContext2D;

    // Dark background
    context.fillStyle = 'rgba(0, 0, 0, 0.9)';
    context.fillRect(0, 0, 512, 512);

    // Title
    context.fillStyle = 'white';
    context.font = '24px Arial';
    context.textAlign = 'center';
    context.fillText('VR Media Controller', 256, 50);

    // Current file info
    const currentFile = this.currentFiles[this.currentIndex];
    if (currentFile) {
      context.font = '18px Arial';
      context.fillText(`File: ${currentFile.name}`, 256, 100);
      context.fillText(`${this.currentIndex + 1} / ${this.currentFiles.length}`, 256, 130);
    }

    // Controls info
    context.font = '16px Arial';
    context.fillText('Use right controller to:', 256, 180);
    context.fillText('• Point at media to move', 256, 210);
    context.fillText('• Use arrow keys for nav', 256, 240);
    context.fillText('• Space for play/pause', 256, 270);

    dynamicTexture.update();

    material.diffuseTexture = dynamicTexture;
    material.emissiveTexture = dynamicTexture;
    material.emissiveColor = new Color3(0.3, 0.3, 0.3);

    this.vrTablet.material = material;
  }

  private setupVRInteractions() {
    if (!this.xr) return;

    // Add pointer selection for VR controllers
    this.scene.onPointerObservable.add((pointerInfo: PointerInfo) => {
      if (pointerInfo.type === PointerEventTypes.POINTERDOWN) {
        const pickResult = pointerInfo.pickInfo;
        if (pickResult?.hit && pickResult.pickedMesh) {
          this.handleMeshSelection(pickResult.pickedMesh);
        }
      }
    });
  }

  private handleMeshSelection(mesh: AbstractMesh) {
    // Handle thumbnail selection or media plane interaction
    if (mesh.metadata && mesh.metadata.fileIndex !== undefined) {
      const fileIndex = mesh.metadata.fileIndex;
      this.selectFileByIndex(fileIndex);
    }
  }

  private setupEventHandlers() {
    // Keyboard controls
    window.addEventListener('keydown', (e) => {
      switch(e.key) {
        case 'ArrowLeft':
        case 'ArrowUp':
          e.preventDefault();
          this.previousFile();
          break;
        case 'ArrowRight':
        case 'ArrowDown':
          e.preventDefault();
          this.nextFile();
          break;
        case 'h':
        case 'H':
          e.preventDefault();
          this.toggleUI();
          break;
        case ' ':
          e.preventDefault();
          this.togglePlayPause();
          break;
        case '[':
          e.preventDefault();
          this.setLoopStart();
          break;
        case ']':
          e.preventDefault();
          this.setLoopEnd();
          break;
        case 'l':
        case 'L':
          e.preventDefault();
          this.toggleLoop();
          break;
      }
    });

    // UI event handlers
    const searchBtn = document.getElementById('searchBtn');
    const refreshBtn = document.getElementById('refreshBtn');
    const toggleUIBtn = document.getElementById('toggleUI');

    searchBtn?.addEventListener('click', () => this.searchFiles());
    refreshBtn?.addEventListener('click', () => this.refreshFiles());
    toggleUIBtn?.addEventListener('click', () => this.toggleUI());

    // Audio unlocking
    this.setupAudioUnlocking();
  }

  private setupAudioUnlocking() {
    const unlockAudio = () => {
      this.audioUnlocked = true;
      console.log('Audio unlocked!');

      document.removeEventListener('click', unlockAudio);
      document.removeEventListener('keydown', unlockAudio);
      document.removeEventListener('touchstart', unlockAudio);
    };

    document.addEventListener('click', unlockAudio);
    document.addEventListener('keydown', unlockAudio);
    document.addEventListener('touchstart', unlockAudio);
  }

  private async loadFiles(pattern?: string) {
    try {
      const url = pattern ?
        `/api/search?pattern=${encodeURIComponent(pattern)}` :
        `/api/files`;

      this.showError(`Fetching from: ${url}`);

      const response = await fetch(url);

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      const data: ServerResponse = await response.json();

      if (data.success && data.files) {
        this.currentFiles = data.files;
        this.currentIndex = 0;
        this.showSuccess(`Loaded ${this.currentFiles.length} files`);
        this.updateThumbnailGrid();
        this.updateFloatingUIFileList();
        if (this.currentFiles.length > 0) {
          this.displayCurrentFile();
        }
      } else {
        this.showError("API returned no files");
      }
    } catch (error) {
      this.showError(`Error: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private updateThumbnailGrid() {
    // Remove the old grid and create a new one
    this.guiTexture.removeControl(this.thumbnailGrid);
    this.createThumbnailGrid();

    // Add file items
    this.populateFileList();
  }

  private updateFloatingUIFileList() {
    if (!this.uiPanelTexture) return;

    const fileListContainer = this.uiPanelTexture.getControlByName("fileListContainer") as StackPanel;
    if (!fileListContainer) return;

    // Clear existing file items
    fileListContainer.clearControls();

    // Add file items
    this.currentFiles.forEach((file, index) => {
      const fileItem = this.createFloatingUIFileItem(file, index);
      fileListContainer.addControl(fileItem);
    });
  }

  private createFloatingUIFileItem(file: MediaFile, index: number) {
    const fileItem = new Grid();
    fileItem.heightInPixels = 60;
    fileItem.background = index === this.currentIndex ? "rgba(0, 120, 255, 0.4)" : "rgba(255, 255, 255, 0.1)";
    fileItem.paddingTop = "5px";
    fileItem.paddingBottom = "5px";
    fileItem.paddingLeft = "10px";
    fileItem.paddingRight = "10px";

    // Create columns for thumbnail, info
    fileItem.addColumnDefinition(80, true);  // Thumbnail
    fileItem.addColumnDefinition(1);         // Info

    // File type icon (since we can't easily load thumbnails in BabylonJS GUI)
    const typeIcon = new TextBlock();
    typeIcon.text = file.type === 'video' ? '🎬' : '🖼️';
    typeIcon.fontSize = "24px";
    typeIcon.color = "white";
    fileItem.addControl(typeIcon, 0, 0);

    // File info
    const fileInfo = new StackPanel();
    fileInfo.isVertical = true;
    fileInfo.spacing = 2;

    const fileName = new TextBlock();
    fileName.text = file.name;
    fileName.fontSize = "16px";
    fileName.color = "white";
    fileName.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    fileName.textWrapping = true;
    fileName.heightInPixels = 20;
    fileInfo.addControl(fileName);

    const fileDetails = new TextBlock();
    fileDetails.text = `${file.type.toUpperCase()} • ${this.formatFileSize(file.size)}`;
    fileDetails.fontSize = "12px";
    fileDetails.color = "#aaa";
    fileDetails.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    fileDetails.heightInPixels = 15;
    fileInfo.addControl(fileDetails);

    fileItem.addControl(fileInfo, 0, 1);

    // Make clickable
    fileItem.isPointerBlocker = true;
    fileItem.onPointerUpObservable.add(() => {
      this.selectFileByIndex(index);
    });

    // Hover effect
    fileItem.onPointerEnterObservable.add(() => {
      if (index !== this.currentIndex) {
        fileItem.background = "rgba(255, 255, 255, 0.2)";
      }
    });

    fileItem.onPointerOutObservable.add(() => {
      if (index !== this.currentIndex) {
        fileItem.background = "rgba(255, 255, 255, 0.1)";
      }
    });

    return fileItem;
  }

  private createThumbnailGrid() {
    this.thumbnailGrid = new Grid();
    this.thumbnailGrid.widthInPixels = 400;
    this.thumbnailGrid.heightInPixels = 900; // Increased from 800 to 900
    this.thumbnailGrid.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    this.thumbnailGrid.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
    this.thumbnailGrid.left = "20px";
    this.thumbnailGrid.background = "rgba(0, 0, 0, 0.8)";

    // Add rows: title, video controls, content
    this.thumbnailGrid.addRowDefinition(40, true);   // Title
    this.thumbnailGrid.addRowDefinition(180, true);  // Video controls - increased from 140 to 180
    this.thumbnailGrid.addRowDefinition(1);          // Content area

    const title = new TextBlock();
    title.text = "Files";
    title.color = "white";
    title.fontSize = "18px";
    title.height = "40px";
    this.thumbnailGrid.addControl(title, 0, 0);

    // Add video controls
    this.addVideoControlsToGUI();

    this.guiTexture.addControl(this.thumbnailGrid);
  }

  private addVideoControlsToGUI() {
    const controlsPanel = new StackPanel();
    controlsPanel.isVertical = true;
    controlsPanel.spacing = 5;
    controlsPanel.paddingTop = "10px";
    controlsPanel.paddingLeft = "10px";
    controlsPanel.paddingRight = "10px";

    // Play/Pause button
    const playButton = Button.CreateSimpleButton("playBtn", "⏸️ Pause");
    playButton.widthInPixels = 120;
    playButton.heightInPixels = 30;
    playButton.color = "white";
    playButton.background = "#28a745";
    playButton.onPointerUpObservable.add(() => {
      this.togglePlayPause();
    });

    // Loop start slider
    const loopStartLabel = new TextBlock();
    loopStartLabel.text = "Loop Start: 00:00";
    loopStartLabel.color = "white";
    loopStartLabel.fontSize = "12px";
    loopStartLabel.height = "15px";
    loopStartLabel.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;

    const loopStartSlider = this.createSlider("loopStart", 0, (value) => {
      if (this.currentVideoTexture) {
        this.loopStartTime = (value / 100) * this.currentVideoTexture.video.duration;
        loopStartLabel.text = `Loop Start: ${this.formatTime(this.loopStartTime)}`;
      }
    });

    // Loop end slider
    const loopEndLabel = new TextBlock();
    loopEndLabel.text = "Loop End: 00:00";
    loopEndLabel.color = "white";
    loopEndLabel.fontSize = "12px";
    loopEndLabel.height = "15px";
    loopEndLabel.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;

    const loopEndSlider = this.createSlider("loopEnd", 100, (value) => {
      if (this.currentVideoTexture) {
        this.loopEndTime = (value / 100) * this.currentVideoTexture.video.duration;
        loopEndLabel.text = `Loop End: ${this.formatTime(this.loopEndTime)}`;
      }
    });

    // Loop toggle checkbox
    const loopToggle = Button.CreateSimpleButton("loopToggle", "✓ Loop Enabled");
    loopToggle.widthInPixels = 120;
    loopToggle.heightInPixels = 25;
    loopToggle.color = "white";
    loopToggle.background = "#007bff";
    loopToggle.onPointerUpObservable.add(() => {
      this.toggleLoop();
      loopToggle.textBlock!.text = this.loopEnabled ? "✓ Loop Enabled" : "✗ Loop Disabled";
      loopToggle.background = this.loopEnabled ? "#007bff" : "#6c757d";
    });

    // Loop mode button (Normal vs Ping-Pong)
    const loopModeButton = Button.CreateSimpleButton("loopMode", "🔄 Normal");
    loopModeButton.widthInPixels = 120;
    loopModeButton.heightInPixels = 25;
    loopModeButton.color = "white";
    loopModeButton.background = "#17a2b8";
    loopModeButton.onPointerUpObservable.add(() => {
      this.toggleLoopMode();
      loopModeButton.textBlock!.text = this.loopMode === 'normal' ? "🔄 Normal" : "🔄 Ping-Pong";
      loopModeButton.background = this.loopMode === 'normal' ? "#17a2b8" : "#fd7e14";
    });

    controlsPanel.addControl(playButton);
    controlsPanel.addControl(loopStartLabel);
    controlsPanel.addControl(loopStartSlider);
    controlsPanel.addControl(loopEndLabel);
    controlsPanel.addControl(loopEndSlider);
    controlsPanel.addControl(loopToggle);
    controlsPanel.addControl(loopModeButton);

    this.thumbnailGrid.addControl(controlsPanel, 1, 0);
  }

  private createSlider(name: string, initialValue: number, onValueChange: (value: number) => void) {
    const slider = new Slider();
    slider.name = name;
    slider.minimum = 0;
    slider.maximum = 100;
    slider.value = initialValue;
    slider.height = "20px";
    slider.width = "360px";
    slider.color = "#007bff";
    slider.background = "#333";
    slider.borderColor = "#555";

    slider.onValueChangedObservable.add((value) => {
      onValueChange(value);
    });

    return slider;
  }

  private populateFileList() {
    // Create scrollable content area
    const scrollViewer = new ScrollViewer();
    scrollViewer.widthInPixels = 380;
    scrollViewer.heightInPixels = 670; // Increased from 610 to 670 (900 - 40 - 180 - 10 padding)
    scrollViewer.background = "rgba(0, 0, 0, 0.3)";

    this.thumbnailGrid.addControl(scrollViewer, 2, 0); // Row 2 for content

    // Create content panel
    const contentPanel = new StackPanel();
    contentPanel.spacing = 5;
    scrollViewer.addControl(contentPanel);

    // Add file items
    this.currentFiles.forEach((file, index) => {
      const fileButton = this.createFileButton(file, index);
      contentPanel.addControl(fileButton);
    });
  }

  private createFileButton(file: MediaFile, index: number): Button {
    const button = Button.CreateSimpleButton(`file_${index}`, '');
    button.widthInPixels = 360;
    button.heightInPixels = 80;
    button.color = index === this.currentIndex ? '#0078ff' : 'white';
    button.background = index === this.currentIndex ? 'rgba(0, 120, 255, 0.3)' : 'rgba(255, 255, 255, 0.1)';
    button.hoverCursor = 'pointer';

    // Create content grid for thumbnail and text
    const contentGrid = new Grid();
    contentGrid.addColumnDefinition(80, true); // thumbnail
    contentGrid.addColumnDefinition(1); // text

    // Add thumbnail
    const thumbnail = new Image(`thumbnail_${index}`, '');
    thumbnail.widthInPixels = 60;
    thumbnail.heightInPixels = 60;
    thumbnail.paddingLeft = "10px";

    if (file.thumbnail_url) {
      thumbnail.source = file.thumbnail_url; // Already has /api/ prefix from backend
    }

    contentGrid.addControl(thumbnail, 0, 0);

    // Add text info
    const textStack = new StackPanel();
    textStack.isVertical = true;
    textStack.paddingLeft = "10px";

    const nameText = new TextBlock();
    nameText.text = file.name;
    nameText.color = 'white';
    nameText.fontSize = '14px';
    nameText.height = '20px';
    nameText.textWrapping = true;
    nameText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;

    const infoText = new TextBlock();
    infoText.text = `${file.type.toUpperCase()} • ${this.formatFileSize(file.size)}`;
    infoText.color = '#aaa';
    infoText.fontSize = '12px';
    infoText.height = '16px';
    infoText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;

    textStack.addControl(nameText);
    textStack.addControl(infoText);
    contentGrid.addControl(textStack, 0, 1);

    button.addControl(contentGrid);

    // Add click handler
    button.onPointerUpObservable.add(() => {
      this.selectFileByIndex(index);
    });

    return button;
  }

  private displayCurrentFile() {
    if (this.currentFiles.length === 0) return;

    const file = this.currentFiles[this.currentIndex];

    // Dispose of previous media
    if (this.currentMediaMesh) {
      this.currentMediaMesh.dispose();
    }
    if (this.currentVideoTexture) {
      this.currentVideoTexture.dispose();
    }

    // Create new display plane
    this.currentMediaMesh = MeshBuilder.CreatePlane('mediaPlane', {
      width: 3,
      height: 4
    }, this.scene);

    this.currentMediaMesh.position = new Vector3(2, 1.6, 0);

    // Fix video orientation by flipping the plane
    if (file.type === 'video') {
      this.currentMediaMesh.rotation.z = Math.PI; // Rotate 180 degrees around Z axis
    }

    // Make it draggable
    this.setupMediaPlaneDragging();

    const material = new StandardMaterial('mediaMaterial', this.scene);

    if (file.type === 'video') {
      this.displayVideo(file, material);
    } else if (file.type === 'image') {
      this.displayImage(file, material);
    }

    this.currentMediaMesh.material = material;
    this.updateThumbnailGrid(); // Refresh to update selection
  }

  private setupMediaPlaneDragging() {
    if (!this.currentMediaMesh) return;

    let isDragging = false;
    let dragStartPosition: Vector3;
    let initialMeshPosition: Vector3;

    this.scene.onPointerObservable.add((pointerInfo: PointerInfo) => {
      if (pointerInfo.type === PointerEventTypes.POINTERDOWN) {
        const pickResult = pointerInfo.pickInfo;
        if (pickResult?.hit && pickResult.pickedMesh === this.currentMediaMesh) {
          isDragging = true;
          dragStartPosition = pickResult.pickedPoint!.clone();
          initialMeshPosition = this.currentMediaMesh!.position.clone();
        }
      }

      if (pointerInfo.type === PointerEventTypes.POINTERMOVE && isDragging && this.currentMediaMesh) {
        const pickResult = pointerInfo.pickInfo;
        if (pickResult?.hit) {
          // Calculate delta in world space
          const deltaPosition = pickResult.pickedPoint!.subtract(dragStartPosition);

          // Constrain movement to X and Y axes only (prevent Z movement)
          const constrainedDelta = new Vector3(deltaPosition.x, deltaPosition.y, 0);

          // Apply movement relative to initial position
          this.currentMediaMesh.position = initialMeshPosition.add(constrainedDelta);
        }
      }

      if (pointerInfo.type === PointerEventTypes.POINTERUP) {
        isDragging = false;
      }
    });
  }

  private displayVideo(file: MediaFile, material: StandardMaterial) {
    const videoUrl = `/api/file/${encodeURIComponent(file.path)}`;

    this.currentVideoTexture = new VideoTexture(
      'videoTexture',
      videoUrl,
      this.scene,
      true,
      true,
      VideoTexture.TRILINEAR_SAMPLINGMODE,
      {
        autoPlay: true,
        muted: !this.audioUnlocked,
        loop: false
      }
    );

    material.diffuseTexture = this.currentVideoTexture;
    material.roughness = 1;
    material.emissiveColor = Color3.White();

    // Setup video event handlers
    this.currentVideoTexture.video.addEventListener('loadedmetadata', () => {
      this.loopStartTime = 0;
      this.loopEndTime = this.currentVideoTexture!.video.duration;
      this.loopDirection = 'forward'; // Reset direction for new video
      this.currentVideoTexture!.video.playbackRate = 1; // Reset playback rate
      console.log(`Video loaded: duration=${this.loopEndTime}s`);
    });

    this.currentVideoTexture.video.addEventListener('timeupdate', () => {
      this.updateVideoLoop(this.currentVideoTexture!.video);
    });
  }

  private displayImage(file: MediaFile, material: StandardMaterial) {
    const imageUrl = `/api/file/${encodeURIComponent(file.path)}`;

    const texture = new Texture(imageUrl, this.scene);
    material.diffuseTexture = texture;
    material.roughness = 1;
  }

  private updateVideoLoop(videoElement: HTMLVideoElement) {
    if (this.loopEnabled && this.loopEndTime > this.loopStartTime) {
      const currentTime = videoElement.currentTime;
      const tolerance = 0.2;

      if (this.loopMode === 'normal') {
        // Normal loop: jump back to start when reaching end
        if (currentTime >= (this.loopEndTime - tolerance)) {
          console.log(`Normal loop: ${this.formatTime(currentTime)} -> ${this.formatTime(this.loopStartTime)}`);
          videoElement.currentTime = this.loopStartTime;

          if (videoElement.paused) {
            videoElement.play().catch(e => console.log('Loop playback error:', e));
          }
        }
      } else if (this.loopMode === 'pingpong') {
        // Ping-pong loop: reverse direction when reaching boundaries
        if (this.loopDirection === 'forward' && currentTime >= (this.loopEndTime - tolerance)) {
          console.log(`Ping-pong: switching to backward at ${this.formatTime(currentTime)}`);
          this.loopDirection = 'backward';
          videoElement.playbackRate = -1; // Play backwards
        } else if (this.loopDirection === 'backward' && currentTime <= (this.loopStartTime + tolerance)) {
          console.log(`Ping-pong: switching to forward at ${this.formatTime(currentTime)}`);
          this.loopDirection = 'forward';
          videoElement.playbackRate = 1; // Play forwards
        }

        // Ensure video continues playing
        if (videoElement.paused) {
          videoElement.play().catch(e => console.log('Ping-pong playback error:', e));
        }
      }
    }
  }

  // Navigation methods
  private previousFile() {
    if (this.currentFiles.length === 0) return;
    const newIndex = (this.currentIndex - 1 + this.currentFiles.length) % this.currentFiles.length;
    this.selectFileByIndex(newIndex);
  }

  private nextFile() {
    if (this.currentFiles.length === 0) return;
    const newIndex = (this.currentIndex + 1) % this.currentFiles.length;
    this.selectFileByIndex(newIndex);
  }

  private selectFileByIndex(index: number) {
    if (index < 0 || index >= this.currentFiles.length) return;

    this.currentIndex = index;
    this.displayCurrentFile();
    this.updateFloatingUIInfo();
    this.updateFloatingUIFileList();
  }

  private updateFloatingUIInfo() {
    if (!this.uiPanelTexture) return;

    const currentFile = this.currentFiles[this.currentIndex];

    // Update current file text
    const currentFileText = this.uiPanelTexture.getControlByName("currentFileText") as TextBlock;
    if (currentFileText && currentFile) {
      currentFileText.text = `${currentFile.name} (${this.currentIndex + 1}/${this.currentFiles.length})`;
    }

    // Update file info text
    const fileInfoText = this.uiPanelTexture.getControlByName("fileInfoText") as TextBlock;
    if (fileInfoText && currentFile) {
      fileInfoText.text = `${currentFile.type.toUpperCase()} • ${this.formatFileSize(currentFile.size)}\nModified: ${new Date(currentFile.modified * 1000).toLocaleDateString()}`;
    }
  }

  // Video control methods
  private togglePlayPause() {
    if (this.currentVideoTexture) {
      const video = this.currentVideoTexture.video;
      if (video.paused) {
        video.play();
        console.log('Video playing');
      } else {
        video.pause();
        console.log('Video paused');
      }
      this.updatePlayPauseButton();
    }
  }

  private updatePlayPauseButton() {
    // Update button in the main UI
    const playButton = this.guiTexture.getControlByName("playBtn") as Button;
    if (playButton && this.currentVideoTexture) {
      const video = this.currentVideoTexture.video;
      if (video.paused) {
        playButton.textBlock!.text = "▶️ Play";
        playButton.background = "#28a745";
      } else {
        playButton.textBlock!.text = "⏸️ Pause";
        playButton.background = "#dc3545";
      }
    }

    // Update button in the floating UI
    const floatingPlayButton = this.uiPanelTexture?.getControlByName("playBtn") as Button;
    if (floatingPlayButton && this.currentVideoTexture) {
      const video = this.currentVideoTexture.video;
      if (video.paused) {
        floatingPlayButton.textBlock!.text = "▶️ Play";
        floatingPlayButton.background = "#28a745";
      } else {
        floatingPlayButton.textBlock!.text = "⏸️ Pause";
        floatingPlayButton.background = "#dc3545";
      }
    }
  }

  private updatePingPongButton() {
    const floatingPingPongButton = this.uiPanelTexture?.getControlByName("pingPongBtn") as Button;
    if (floatingPingPongButton) {
      const text = this.loopMode === 'normal' ? "🏓 Ping-Pong: OFF" : "🏓 Ping-Pong: ON";
      const background = this.loopMode === 'normal' ? "#6c757d" : "#17a2b8";
      floatingPingPongButton.textBlock!.text = text;
      floatingPingPongButton.background = background;
    }
  }

  private setLoopStart() {
    if (this.currentVideoTexture) {
      this.loopStartTime = this.currentVideoTexture.video.currentTime;
      console.log(`Loop start set to ${this.formatTime(this.loopStartTime)}`);
    }
  }

  private setLoopEnd() {
    if (this.currentVideoTexture) {
      this.loopEndTime = this.currentVideoTexture.video.currentTime;
      console.log(`Loop end set to ${this.formatTime(this.loopEndTime)}`);
    }
  }

  private toggleLoop() {
    this.loopEnabled = !this.loopEnabled;
    console.log(`Loop ${this.loopEnabled ? 'enabled' : 'disabled'}`);
  }

  private toggleLoopMode() {
    this.loopMode = this.loopMode === 'normal' ? 'pingpong' : 'normal';
    this.loopDirection = 'forward'; // Reset direction when changing mode
    console.log(`Loop mode: ${this.loopMode}`);
  }

  // UI methods
  private toggleUI() {
    this.uiVisible = !this.uiVisible;
    this.thumbnailGrid.isVisible = this.uiVisible;

    const toggleBtn = document.getElementById('toggleUI');
    if (toggleBtn) {
      toggleBtn.textContent = this.uiVisible ? '≡ Hide' : '≡ Files';
    }
  }

  private async searchFiles() {
    const input = document.getElementById('searchInput') as HTMLInputElement;
    const pattern = input.value.trim();
    await this.loadFiles(pattern);
  }

  private async refreshFiles() {
    try {
      await fetch(`/api/refresh`, { method: 'POST' });
      await this.loadFiles();
    } catch (error) {
      this.showError(`Refresh failed: ${error}`);
    }
  }

  // Utility methods
  private formatTime(seconds: number): string {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }

  private formatFileSize(bytes: number): string {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
    return (bytes / (1024 * 1024 * 1024)).toFixed(1) + ' GB';
  }
}

// Import ScrollViewer from GUI
import { ScrollViewer } from '@babylonjs/gui';

// Initialize the application
new MediaBrowser3D();
