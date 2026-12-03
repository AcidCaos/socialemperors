package loader
{
   import flash.display.Loader;
   import flash.display.Sprite;
   import flash.display.StageAlign;
   import flash.display.StageScaleMode;
   import flash.events.Event;
   import flash.events.TimerEvent;
   import flash.external.ExternalInterface;
   import flash.geom.Point;
   import flash.media.SoundMixer;
   import flash.media.SoundTransform;
   import flash.utils.Timer;
   import flash.events.ProgressEvent;
   import flash.filters.GlowFilter;
   import flash.net.URLLoader;
   import flash.net.URLLoaderDataFormat;
   import flash.net.URLRequest;
   import flash.system.LoaderContext;
   import flash.system.Security;
   import flash.text.AntiAliasType;
   import flash.text.TextField;
   import flash.text.TextFieldAutoSize;
   import flash.text.TextFormat;
   import flash.text.TextFormatAlign;
   import flash.utils.ByteArray;
   
   [SWF(width="760",height="600",backgroundColor="#ffffff",frameRate="30")]
   public class SELoader extends Sprite
   {
      
      Security.allowDomain("*");
      
      protected var file:String;
      
      protected var ur:URLRequest;
      
      protected var uld:URLLoader;
      
      protected var ld:Loader;
      
      protected var lc:LoaderContext;
      
      protected var ba:ByteArray;
      
      protected var tf:TextField;
      
      protected var tfor:TextFormat;
      
      public var MyFontClass:Class = SELoader_MyFontClass;
      
      private var animatedBgd:AnimatedBgdMC;
      private var bridgeTimer:Timer;
      private var restoredTutorial:Boolean = false;
      private var restoreSelection:Boolean = false;
      private var preferredQuality:String = "medium";
      private var browserReady:Boolean = false;
      
      public function SELoader()
      {
         super();
         stage.scaleMode = StageScaleMode.NO_SCALE;
         stage.align = StageAlign.TOP_LEFT;
         this.animatedBgd = new AnimatedBgdMC();
         this.animatedBgd.x = -160;
         this.animatedBgd.y = -225;
         this.addChild(this.animatedBgd);
         this.addEventListener(Event.ENTER_FRAME,this.rotateGraphics);
         this.tfor = new TextFormat("BlockBertholdRegular",52,16777215,true,false,false,null,null,TextFormatAlign.CENTER);
         this.tf = new TextField();
         this.tf.embedFonts = true;
         this.tf.selectable = false;
         this.tf.autoSize = TextFieldAutoSize.CENTER;
         this.tf.text = "Loading";
         this.tf.setTextFormat(this.tfor);
         this.tf.x = stage.stageWidth / 2 - this.tf.width / 2;
         this.tf.y = 10;
         this.tf.filters = [new GlowFilter(128,1,6,6,60)];
         this.tf.antiAliasType = AntiAliasType.ADVANCED;
         addChild(this.tf);
         if(loaderInfo.parameters.hasOwnProperty("swftoload"))
         {
            this.file = loaderInfo.parameters["swftoload"];
         }
         this.ur = new URLRequest(this.file);
         this.uld = new URLLoader();
         this.uld.dataFormat = URLLoaderDataFormat.BINARY;
         this.uld.addEventListener(Event.COMPLETE,this.onComplete);
         this.uld.addEventListener(ProgressEvent.PROGRESS,this.onProgress);
         this.uld.load(this.ur);
      }
      
      private function rotateGraphics(param1:Event) : void
      {
         this.animatedBgd.globe_mc.rotation += 0.15;
         this.animatedBgd.rotatingPattern_mc.rotation -= 0.15;
      }
      
      public function onProgress(param1:ProgressEvent) : void
      {
         this.tf.text = "" + Math.round(param1.bytesLoaded / param1.bytesTotal * 100) + "%";
         this.tf.setTextFormat(this.tfor);
      }
      
      public function onComplete(param1:Event) : void
      {
         this.removeEventListener(Event.ENTER_FRAME,this.rotateGraphics);
         while(numChildren > 0)
         {
            removeChildAt(0);
         }
         this.uld.removeEventListener(Event.COMPLETE,this.onComplete);
         this.uld.removeEventListener(ProgressEvent.PROGRESS,this.onProgress);
         this.ba = this.uld.data as ByteArray;
         this.lc = new LoaderContext(false,loaderInfo.applicationDomain);
         this.ld = new Loader();
         addChild(this.ld);
         this.ld.loadBytes(this.ba,this.lc);
         if(ExternalInterface.available) {
            ExternalInterface.addCallback("applyGameSettings", this.applyGameSettings);
            ExternalInterface.addCallback("readGameSettings", this.readGameSettings);
            ExternalInterface.addCallback("applyServerCash", this.applyServerCash);
            ExternalInterface.addCallback("flushPendingCommands", this.flushPendingCommands);
            ExternalInterface.addCallback("selectTutorialVillager", this.selectTutorialVillager);
            ExternalInterface.addCallback("resumeTutorialInput", this.resumeTutorialInput);
            ExternalInterface.addCallback("setBrowserReady", this.setBrowserReady);
            ExternalInterface.addCallback("orderBattleArmy", this.orderBattleArmy);
            ExternalInterface.addCallback("readBattleState", this.readBattleState);
         }
         this.bridgeTimer = new Timer(500);
         this.bridgeTimer.addEventListener(TimerEvent.TIMER, this.maintainTutorial);
         this.bridgeTimer.start();
      }

      private function gameBase():Object {
         if(this.ld == null || this.ld.content == null) return null;
         try { return this.ld.content.loaderInfo.applicationDomain.getDefinition("core.Base"); }
         catch(error:Error) { return null; }
      }

      public function applyGameSettings(settings:Object):Object {
         var base:Object = this.gameBase();
         if(base == null || base.Main == null || base.Gui == null || base.Sound == null) return {ready:false};
         try {
            var music:Boolean = Boolean(settings.music);
            if(Boolean(base.Gui.musicOn) != music) base.Gui.toggleMusic();
            if(Boolean(settings.effects)) base.Sound.startSfx();
            else base.Sound.stopSfx();
            SoundMixer.soundTransform = new SoundTransform(Math.max(0, Math.min(1, Number(settings.volume) / 100)));
            var quality:String = String(settings.quality);
            if(quality == "low" || quality == "medium" || quality == "high" || quality == "best") {
               this.preferredQuality = quality;
               stage.quality = quality;
            }
            base.Main.settings.flush();
            return this.readGameSettings();
         } catch(error:Error) { return {ready:false}; }
      }

      public function readGameSettings():Object {
         var base:Object = this.gameBase();
         if(base == null || base.Main == null || base.Gui == null || base.Player == null) return {ready:false};
         try {
            var targets:Array = [];
            if(base.Main.tutorialMode && base.Main.tutorial != null && base.Main.tutorial.getStep() <= 3) {
               var constants:Object = this.ld.content.loaderInfo.applicationDomain.getDefinition("core.Constants");
               for each(var candidate:Object in base.Iso.arPlayerIsoFightingElements) {
                  if(candidate != null && !candidate.bDead && candidate.buildingReference != null &&
                     candidate.buildingReference.building.subcat_functional == constants.SUBCATFUNC_UNIT_PEASANT) {
                     var point:Point = candidate.localToGlobal(new Point(0, -15));
                     if(point.x > 0 && point.x < 760 && point.y > 0 && point.y < 600) targets.push({x:point.x,y:point.y});
                  }
               }
            }
            return {ready:true, mapReady:Boolean(base.Main.mapaInicializado) && !base.Main.loadingData && !base.Main.addingBuildings && base.Player.isLoaded, paused:Boolean(base.Main.bGamePaused), mapEnabled:Boolean(base.Main.mapEnabled), mapLocked:Boolean(base.Main.mapLocked), inputState:int(base.Main.mState), selected:int(base.Main.hitArray.length), mouseX:stage.mouseX, mouseY:stage.mouseY, stageWidth:stage.stageWidth, stageHeight:stage.stageHeight, mode:int(base.Main.gameMode), pendingCommands:int(base.Commands.commandQueueLength), sending:base.Commands.currentPacket != null, population:int(base.Player.iPopulationCurrent), maxPopulation:int(base.Player.iPopulationMax), villagerTargets:targets, music:Boolean(base.Main.settings.data.music), effects:Boolean(base.Main.settings.data.sfx),
               volume:Math.round(SoundMixer.soundTransform.volume * 100), quality:stage.quality,
               tutorial:Boolean(base.Main.tutorialMode), step:base.Main.tutorial != null ? int(base.Main.tutorial.getStep()) : -1,
               cash:int(base.Player.iCash)};
         } catch(error:Error) { return {ready:false}; }
      }

      public function applyServerCash(amount:Number):Boolean {
         var base:Object = this.gameBase();
         if(base == null || base.Player == null || base.Gui == null || isNaN(amount) || amount < 0 || amount > 2147483647) return false;
         try {
            base.Player.iCash = int(amount);
            base.Player.playerInfo.cash = int(amount);
            base.Gui.adjustStats();
            return true;
         } catch(error:Error) { return false; }
      }

      public function flushPendingCommands():Boolean {
         var base:Object = this.gameBase();
         if(base == null || base.Commands == null || base.Commands.locked) return false;
         base.Commands.sendCommands();
         return true;
      }

      private function maintainTutorial(event:TimerEvent):void {
         if(stage != null && stage.quality.toLowerCase() != this.preferredQuality) stage.quality = this.preferredQuality;
         var base:Object = this.gameBase();
         if(base == null || base.Main == null || base.Player == null || base.PopUp == null) return;
         try {
            if(!base.Main.tutorialMode || base.Main.tutorial == null) return;
            // The highlight and guide are decorative. They must not steal map clicks.
            if(base.PopUp.fondoNegroTutorial != null) {
               base.PopUp.fondoNegroTutorial.mouseEnabled = false;
               base.PopUp.fondoNegroTutorial.mouseChildren = false;
            }
            base.Main.tutorial.mouseEnabled = false;
            base.Main.tutorial.mouseChildren = false;
            if(!this.restoredTutorial && base.Player.isLoaded) {
               this.restoredTutorial = true;
               var step:int = int(base.Player.playerInfo.tutorial_step);
               if(step > 0 && step < 31 && base.Main.tutorial.getStep() == 0) {
                  base.Main.tabsLocked = false;
                  base.Main.mapLocked = false;
                  base.Main.setMouseToInquire();
                  base.Main.enableMap();
                  this.restoreSelection = step == 4;
                  if(step == 11) base.Main.tutorial.setStep(step);
                  else {
                     base.Main.tutorial.currentStep = step - 1;
                     base.Main.tutorial.nextStep();
                  }
               }
            }
            if(this.browserReady && this.restoreSelection && base.Main.tutorial.getStep() == 4) {
               this.restoreSelection = !this.selectTutorialVillager();
            }
         } catch(error:Error) { }
      }

      public function readBattleState(details:Boolean = false):Object {
         var base:Object = this.gameBase();
         if(base == null || base.Main == null || base.Iso == null || base.PopUp == null) return {active:false};
         try {
            var active:Boolean = int(base.Main.gameMode) == 3 && !base.Main.bModeQuest && !base.Main.bModeSpy;
            var fighting:int = 0;
            var army:Array = [];
            if(details && active && base.Main.mapaInicializado && !base.Main.loadingData) {
               for each(var unit:Object in base.Iso.arPlayerUnits) {
                  if(unit != null && !unit.bDead && unit.buildingReference != null) {
                     if(unit.TargetElement != null) fighting++;
                     army.push({id:int(unit.buildingReference.building.id),x:int(unit.buildingReference.tx),y:int(unit.buildingReference.ty),px:Number(unit.x),py:Number(unit.y),moving:Boolean(unit.bMoving)});
                  }
               }
            }
            return {active:active, paused:Boolean(base.Main.bGamePaused), frame:int(base.Iso.uiGameFrame), canOrder:active && !base.Main.loadingData && base.Main.mapaInicializado && base.PopUp.confirmWindow == null && base.PopUp.alertWindow == null,
               fighting:fighting, army:army, enemies:active ? base.Iso.arEnemyIsoFightingElements.length : 0};
         } catch(error:Error) { return {active:false}; }
      }

      public function orderBattleArmy():Object {
         var state:Object = this.readBattleState();
         if(!state.canOrder) return {ordered:0, reason:"not_ready"};
         var base:Object = this.gameBase();
         try {
            var enemies:Array = [];
            for each(var enemy:Object in base.Iso.arEnemyIsoFightingElements) {
               if(enemy != null && !enemy.bDead && enemy.buildingReference != null && base.Iso.isElementValidTarget(enemy)) enemies.push(enemy);
            }
            if(enemies.length == 0) return {ordered:0, reason:"no_enemy"};
            var target:Object = null;
            base.Main.pauseGame(false);
            base.Main.enableMap();
            var combatIds:Object = {};
            for each(var row:Array in base.Iso.getCurrentArmy()) combatIds[String(row[0])] = true;
            var ordered:int = 0;
            base.Main.setMouseToInquire();
            base.Main.deseleccionarElementos();
            for each(var unit:Object in base.Iso.arPlayerUnits) {
               if(unit == null || unit.bDead || unit.buildingReference == null || !combatIds[String(unit.buildingReference.building.id)]) continue;
               var candidates:Array = [];
               for each(enemy in enemies) candidates.push({enemy:enemy,distance:Number(base.Iso.distance(unit,enemy)[0])});
               candidates.sortOn("distance", Array.NUMERIC);
               var attempts:int = 0;
               for each(var candidate:Object in candidates) {
                  if(attempts++ >= 8) break;
                  unit.IA_Attack(candidate.enemy);
                  if(unit.TargetElement != null && (candidate.distance <= unit.iAttackRange || unit.myMove[0] != 0 || unit.myMove[1] != 0)) {
                     if(target == null) target = candidate.enemy;
                     ordered++; base.Main.seleccionarElemento(unit); break;
                  }
                  unit.TargetElement = null;
               }
            }
            var initializer:Object = this.ld.content.loaderInfo.applicationDomain.getDefinition("core.MapInitializer");
            if(target != null) initializer.centerMapOnElement(target);
            return {ordered:ordered, reason:ordered > 0 ? "ok" : "no_route"};
         } catch(error:Error) { return {ordered:0, reason:"unavailable"}; }
      }

      public function setBrowserReady():void {
         this.browserReady = true;
      }

      public function resumeTutorialInput():Boolean {
         var base:Object = this.gameBase();
         if(base == null || !base.Main.tutorialMode || base.Main.tutorial == null) return false;
         var step:int = int(base.Main.tutorial.getStep());
         if(step != 3 && step != 4) return false;
         base.Main.mapLocked = false;
         base.Main.setMouseToInquire();
         base.Main.enableMap();
         return true;
      }

      public function selectTutorialVillager():Boolean {
         var base:Object = this.gameBase();
         if(base == null || !base.Main.tutorialMode || base.Main.tutorial == null || !(base.Main.tutorial.getStep() == 3 || base.Main.tutorial.getStep() == 4 || base.Main.tutorial.getStep() == 2 && base.Player.iPopulationCurrent >= base.Player.iPopulationMax)) return false;
         try {
            var constants:Object = this.ld.content.loaderInfo.applicationDomain.getDefinition("core.Constants");
            var units:Array = base.Iso.arPlayerIsoFightingElements;
            for each(var unit:Object in units) {
               if(unit != null && !unit.bDead && unit.buildingReference != null &&
                  unit.buildingReference.building.subcat_functional == constants.SUBCATFUNC_UNIT_PEASANT) {
                  if(base.Main.tutorial.getStep() == 2) base.Main.tutorial.nextStep();
                  base.Main.deseleccionarElementos();
                  base.Main.seleccionarElemento(unit);
                  if(base.Main.tutorial.getStep() == 3) base.Main.tutorial.nextStep();
                  base.Main.mapLocked = false;
                  base.Main.enableMap();
                  return true;
               }
            }
         } catch(error:Error) { }
         return false;
      }
   }
}

