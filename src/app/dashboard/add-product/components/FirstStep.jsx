"use client";
import React, { useState, useEffect, useRef } from "react";
import Image from "next/image";
import { Spinner, Button } from "@heroui/react";
import { IoIosCamera } from "react-icons/io";
import { MdCrop } from "react-icons/md";
import { toast } from "react-toastify";
import { useDispatch, useSelector } from "react-redux";
import axios from "axios";
import { setUploadedImagesOfProduct } from "@/features/productSlice";
import { resizeImageFile } from "./resizeImage";
import { uploadProductPhoto, prepareDirectUpload } from "./directUpload";
import { startAnalysis } from "./aiAnalysis";
import CropModal from "./CropModal";

// Up to 4 photos per product — matches what the AI analysis uses (it caps at 4).
const MAX_IMAGES = 4;

// Pause after the photos settle before the AI is started early (see below).
const EARLY_AI_DELAY_MS = 1500;

// A returning user may still have the old { frontView, sideView, ... } object
// persisted in localStorage (key "fash"). Turn either shape into an ordered
// array, dropping empty slots — Object.values keeps the front -> side -> back
// -> detail order, so the old "main" (front) photo stays first.
const toImageArray = (stored) =>
  Array.isArray(stored)
    ? stored.filter(Boolean)
    : Object.values(stored || {}).filter(Boolean);

const FirstStep = ({ handleSaveUrl, handleBackStep, prefetchStoreId }) => {
  const dispatch = useDispatch();
  const topRef = useRef(null);
  const fileInputRef = useRef(null);

  // Completed uploads, in the order they were added.
  const [images, setImages] = useState([]);
  // How many photos are still uploading right now (drives spinners + disables).
  const [uploadingCount, setUploadingCount] = useState(0);
  // Index currently being removed, or null.
  const [deletingIndex, setDeletingIndex] = useState(null);

  // True while a crop's re-upload is replacing a tile.
  const [cropBusy, setCropBusy] = useState(false);
  // Index of the tile the user chose to crop (just-added or long since
  // landed — same button either way), or null.
  const [editCropIndex, setEditCropIndex] = useState(null);

  // Camera state
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [availableCameras, setAvailableCameras] = useState([]);
  const [currentCameraIndex, setCurrentCameraIndex] = useState(0);
  const [currentFacingMode, setCurrentFacingMode] = useState("environment");
  const [camerasDetected, setCamerasDetected] = useState(false);
  const cameraContainerRef = useRef(null);
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);

  const storedProductImages = useSelector(
    (state) => state.product.uploadedImages,
  );

  // Restore any photos already added earlier in this add-product flow.
  useEffect(() => {
    const restored = toImageArray(storedProductImages);
    if (restored.length > 0) setImages(restored);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep redux (and the "fash" localStorage persist) in sync with every
  // add/remove/crop as it happens, not just on Next/Back — otherwise a
  // mid-step refresh restores an earlier snapshot instead of what's on
  // screen (e.g. a deleted photo reappearing after its Cloudinary asset
  // was already gone).
  useEffect(() => {
    dispatch(setUploadedImagesOfProduct(images));
  }, [images, dispatch]);

  const remainingSlots = MAX_IMAGES - images.length - uploadingCount;
  const atLimit = remainingSlots <= 0;

  // Resolve a friendly message for an upload failure the same way
  // everywhere it's reported, instead of repeating this per call site.
  const uploadErrorMessage = (error) =>
    error.code === "ECONNABORTED"
      ? "Upload timed out. Please check your connection and try again."
      : error.response?.data?.error ||
        error.message ||
        "Failed to upload image.";

  // Fetch the upload permission while the store is still choosing photos, so
  // even the first photo doesn't wait for it.
  useEffect(() => {
    prepareDirectUpload();
  }, []);

  // ── Upload one already-validated file ──
  // Straight to Cloudinary (see directUpload.js); falls back to /api/upload.
  // Old version, kept for reference:
  //   const formData = new FormData();
  //   formData.append("file", resized);
  //   formData.append("isProfileImage", false);
  //   const response = await axios.post("/api/upload", formData, {
  //     headers: { "Content-Type": "multipart/form-data" }, timeout: 60000 });
  const uploadOne = async (file) => {
    const resized = await resizeImageFile(file);
    // Photos picked together upload side by side and share the connection,
    // so each one is allowed longer than when they went one at a time.
    const uploaded = await uploadProductPhoto(resized, { timeoutMs: 60000 });

    return {
      url: uploaded.url,
      publicId: uploaded.publicId,
      originalUrl: uploaded.url,
      originalPublicId: uploaded.publicId,
    };
  };

  const addFile = async (file) => {
    setUploadingCount((c) => c + 1);
    try {
      const uploaded = await uploadOne(file);
      setImages((prev) => [...prev, uploaded]);
    } catch (error) {
      toast.error(uploadErrorMessage(error));
    } finally {
      setUploadingCount((c) => c - 1);
    }
  };

  // Crop a tile — new or long since landed, it's the same button and the
  // same flow: upload the new crop, swap it
  // into that same slot, then best-effort clean up the old Cloudinary asset.
  const handleEditCropConfirm = async (croppedFile, err) => {
    if (err) {
      toast.error(err.message);
      return;
    }
    const targetIndex = editCropIndex;
    const previous = images[targetIndex];
    setCropBusy(true);
    try {
      const uploaded = await uploadOne(croppedFile);
      setImages((prev) =>
        prev.map((img, i) => (i === targetIndex ? uploaded : img)),
      );
      setEditCropIndex(null);
      if (previous?.publicId) {
        axios
          .delete(
            `/api/upload?publicId=${previous.publicId}&removeBgPublicId=${
              previous.removePublicId || ""
            }`,
          )
          .catch(() => {});
      }
    } catch (error) {
      toast.error(uploadErrorMessage(error));
    } finally {
      setCropBusy(false);
    }
  };

  const handleEditCropCancel = () => setEditCropIndex(null);

  const openFilePicker = () => {
    setIsCameraOpen(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
      fileInputRef.current.click();
    }
  };

  const handleFilesSelected = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (files.length === 0) return;

    // Only images — reject the batch if anything else is in it.
    const allImages = files.every((file) => file.type.startsWith("image/"));
    if (!allImages) {
      toast.error("Please upload images only.", {
        position: "top-right",
        autoClose: 3000,
      });
      return;
    }

    if (remainingSlots <= 0) {
      toast.error(`You can add up to ${MAX_IMAGES} photos.`);
      return;
    }

    const filesToUse = files.slice(0, remainingSlots);
    if (files.length > remainingSlots) {
      toast.warn(
        `Only ${remainingSlots} photo slot${
          remainingSlots > 1 ? "s" : ""
        } available — added the first ${filesToUse.length}.`,
      );
    }

    if (topRef.current) {
      topRef.current.scrollIntoView({ behavior: "smooth" });
    }

    // All photos upload at the same time, but are added to the grid in the
    // order they were picked: each waits for the ones before it to land
    // first. A failed photo is skipped (with its own error) and doesn't hold
    // up the rest. Each lands uncropped — cropping is an option on the tile.
    setUploadingCount((c) => c + filesToUse.length);
    const uploads = filesToUse.map((file) => {
      const upload = uploadOne(file);
      // Handled in order below; this only stops a later photo that fails
      // early from being reported as an unhandled error in the meantime.
      upload.catch(() => {});
      return upload;
    });
    for (const upload of uploads) {
      try {
        // eslint-disable-next-line no-await-in-loop
        const uploaded = await upload;
        setImages((prev) => [...prev, uploaded]);
      } catch (error) {
        toast.error(uploadErrorMessage(error));
      } finally {
        setUploadingCount((c) => c - 1);
      }
    }
  };

  const handleRemove = async (index) => {
    const image = images[index];
    if (!image) return;
    setDeletingIndex(index);
    try {
      await axios.delete(
        `/api/upload?publicId=${image.publicId}&removeBgPublicId=${
          image.removePublicId || ""
        }`,
      );
      setImages((prev) => prev.filter((_, i) => i !== index));
      toast.success("Image deleted successfully!", {
        position: "top-right",
        autoClose: 2000,
      });
    } catch (error) {
      toast.error("Error deleting image. Please try again.");
    } finally {
      setDeletingIndex(null);
    }
  };

  // ── Camera ──
  const detectCameras = async () => {
    if (camerasDetected) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoDevices = devices.filter(
        (device) => device.kind === "videoinput",
      );
      setAvailableCameras(videoDevices);

      const backCameraIndex = videoDevices.findIndex(
        (device) =>
          device.label.toLowerCase().includes("back") ||
          device.label.toLowerCase().includes("rear") ||
          device.label.toLowerCase().includes("environment"),
      );
      if (backCameraIndex !== -1) setCurrentCameraIndex(backCameraIndex);
      setCamerasDetected(true);
    } catch (err) {
      console.error("Camera detection failed", err);
    }
  };

  const stopStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current?.srcObject) {
      videoRef.current.srcObject.getTracks().forEach((track) => track.stop());
    }
  };

  const startCamera = async (cameraIndex = null, facingMode = null) => {
    try {
      stopStream();

      let constraints;
      if (cameraIndex !== null && availableCameras[cameraIndex]?.deviceId) {
        constraints = {
          video: {
            deviceId: { exact: availableCameras[cameraIndex].deviceId },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
        };
      } else if (facingMode) {
        constraints = {
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
        };
      } else {
        constraints = {
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
        };
      }

      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        streamRef.current = stream;
      }
      setTimeout(() => detectCameras(), 500);
      if (cameraIndex !== null) setCurrentCameraIndex(cameraIndex);
      if (facingMode) setCurrentFacingMode(facingMode);
    } catch (err) {
      console.error("Error accessing camera:", err);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
        });
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          streamRef.current = stream;
        }
        setTimeout(() => detectCameras(), 500);
      } catch (fallbackErr) {
        console.error("Fallback camera access failed:", fallbackErr);
        toast.error("Could not access camera. Please check permissions.");
      }
    }
  };

  const handleCameraClick = () => {
    if (atLimit) {
      toast.error(`You can add up to ${MAX_IMAGES} photos.`);
      return;
    }
    setIsCameraOpen(true);
    setTimeout(() => {
      cameraContainerRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    }, 300);

    const backCameraIndex = availableCameras.findIndex(
      (device) =>
        device.label.toLowerCase().includes("back") ||
        device.label.toLowerCase().includes("rear") ||
        device.label.toLowerCase().includes("environment"),
    );
    startCamera(backCameraIndex !== -1 ? backCameraIndex : null, "environment");
  };

  const flipCamera = () => {
    if (availableCameras.length > 1) {
      const nextIndex = (currentCameraIndex + 1) % availableCameras.length;
      startCamera(nextIndex);
    } else {
      const newFacingMode =
        currentFacingMode === "environment" ? "user" : "environment";
      startCamera(null, newFacingMode);
      setCurrentFacingMode(newFacingMode);
    }
  };

  const captureImage = () => {
    if (!canvasRef.current || !videoRef.current) return;
    const context = canvasRef.current.getContext("2d");
    canvasRef.current.width = videoRef.current.videoWidth;
    canvasRef.current.height = videoRef.current.videoHeight;
    context.drawImage(videoRef.current, 0, 0);

    canvasRef.current.toBlob(
      async (blob) => {
        setIsCameraOpen(false);
        stopStream();
        if (!blob) return;
        if (remainingSlots <= 0) {
          toast.error(`You can add up to ${MAX_IMAGES} photos.`);
          return;
        }
        const file = new File([blob], "camera-photo.jpeg", {
          type: "image/jpeg",
        });
        await addFile(file);
      },
      "image/jpeg",
      0.9,
    );
  };

  // Stop the camera when leaving the step.
  useEffect(() => {
    return () => stopStream();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Step navigation ──
  // Redux is already kept in sync with `images` on every change (see the
  // sync effect above), so there's nothing left to commit here.
  const handleNext = () => handleSaveUrl();
  const handleBack = () => handleBackStep();

  const busy =
    uploadingCount > 0 ||
    deletingIndex !== null ||
    cropBusy ||
    editCropIndex !== null;

  // Start the AI on these photos while the store is still looking at them,
  // so the form is (nearly) ready when they press Next. Waits until nothing
  // is uploading, deleting or being cropped, plus a short pause, so a store
  // still arranging photos doesn't trigger a run per change. Only on the
  // store dashboard (the guest "try" flow passes no store id).
  useEffect(() => {
    if (!prefetchStoreId || busy || images.length === 0) return undefined;
    const urls = images.map((image) => image.url);
    const timer = setTimeout(() => startAnalysis(urls, prefetchStoreId), EARLY_AI_DELAY_MS);
    return () => clearTimeout(timer);
  }, [images, busy, prefetchStoreId]);

  return (
    <div
      ref={topRef}
      className="bg-white shadow rounded-lg p-6 mt-[2rem] mb-[90px]"
    >
      <div className="text-center">
        {isCameraOpen && (
          <div
            ref={cameraContainerRef}
            className="camera-container relative lg:w-[50%] w-full m-auto scroll-mt-36"
          >
            <div className="relative">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="border rounded-lg shadow-lg w-full max-h-[75vh] object-cover"
              />
              <div className="absolute bottom-6 left-0 right-0 flex justify-center items-center gap-4 z-10">
                {availableCameras.length > 1 && (
                  <Button
                    onPress={flipCamera}
                    isIconOnly
                    className="bg-white/30 backdrop-blur-sm text-white rounded-full w-12 h-12 min-w-0 shadow-lg border border-white/40"
                    aria-label="Flip camera"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      fill="none"
                      viewBox="0 0 24 24"
                      strokeWidth={2}
                      stroke="currentColor"
                      className="w-6 h-6"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99"
                      />
                    </svg>
                  </Button>
                )}
                <button
                  type="button"
                  onClick={captureImage}
                  className="w-16 h-16 rounded-full bg-white/40 backdrop-blur-sm border-4 border-white shadow-lg flex items-center justify-center active:scale-90 transition-transform"
                  aria-label="Capture photo"
                >
                  <span className="w-12 h-12 rounded-full bg-white block" />
                </button>
              </div>
            </div>
            <canvas ref={canvasRef} className="hidden" />
          </div>
        )}

        {/* Hidden multi-select input behind the "+" frame */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          onChange={handleFilesSelected}
          className="hidden"
        />

        <p className="lg:text-[1.4rem] text-[2rem]">Add product image</p>
        <p className="text-[1.2rem] text-gray-500 mt-0">
          ( Add up to {MAX_IMAGES} photos — they can be selected all at once )
        </p>
        {/* The label is where the AI reads brand, size and fabric — a clear
            photo of it makes the biggest difference to the result. */}
        <p className="text-[1.2rem] text-gray-700 mt-2 inline-block rounded-md bg-amber-50 border border-amber-200 px-3 py-1">
          Tip: add a clear photo of the label or tag — it gives the best brand, size and fabric.
        </p>

        {/* Ordered list of photos, with the "+" frame at the end */}
        <div className="grid lg:grid-cols-3 grid-cols-2 gap-4 mt-6">
          {images.map((image, index) => (
            <div
              key={image.publicId || index}
              className="relative border rounded-lg p-2 bg-[#f1f3f1] flex items-center justify-center aspect-square"
            >
              <Button
                isIconOnly
                isDisabled={busy}
                onPress={() => handleRemove(index)}
                aria-label={`Remove photo ${index + 1}`}
                className={`absolute right-2 top-2 z-10 min-w-0 w-9 h-9 rounded-full text-white shadow-lg ${
                  busy
                    ? "bg-gray-400 cursor-not-allowed opacity-50"
                    : "bg-red-600 hover:bg-red-700"
                }`}
              >
                {deletingIndex === index ? (
                  <Spinner size="sm" color="white" />
                ) : (
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    fill="none"
                    viewBox="0 0 24 24"
                    strokeWidth={2.5}
                    stroke="currentColor"
                    className="w-5 h-5"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M6 18L18 6M6 6l12 12"
                    />
                  </svg>
                )}
              </Button>
              <Button
                isIconOnly
                isDisabled={busy}
                onPress={() => setEditCropIndex(index)}
                aria-label={`Crop photo ${index + 1}`}
                className={`absolute left-2 top-2 z-10 min-w-0 w-9 h-9 rounded-full text-white shadow-lg ${
                  busy
                    ? "bg-gray-400 cursor-not-allowed opacity-50"
                    : "bg-blue-600 hover:bg-blue-700"
                }`}
              >
                <MdCrop className="w-5 h-5" />
              </Button>
              <Image
                src={image.url}
                alt={`Product photo ${index + 1}`}
                width="300"
                height="300"
                layout="intrinsic"
                className="rounded max-h-full w-auto object-contain"
                unoptimized
              />
            </div>
          ))}

          {/* One spinner tile per in-flight upload */}
          {Array.from({ length: uploadingCount }).map((_, i) => (
            <div
              key={`uploading-${i}`}
              className="border rounded-lg p-2 bg-[#f1f3f1] flex flex-col items-center justify-center aspect-square"
            >
              <Spinner size="sm" color="success" />
              <p className="text-[1rem] text-gray-500 mt-2">Uploading…</p>
            </div>
          ))}

          {/* The "+" frame — add more photos */}
          {!atLimit && (
            <div className="border-2 border-dashed border-gray-300 rounded-lg bg-[#f1f3f1] flex flex-col items-center justify-center aspect-square gap-3 p-4">
              <Button
                isIconOnly
                type="button"
                isDisabled={busy}
                onPress={openFilePicker}
                aria-label="Add photos"
                className="dark-btn w-16 h-16 min-w-0 rounded-full text-[2.4rem] leading-none"
              >
                +
              </Button>
              <Button
                type="button"
                isDisabled={busy}
                onPress={handleCameraClick}
                aria-label="Take a photo with the camera"
                className="dark-btn"
              >
                <IoIosCamera />
              </Button>
            </div>
          )}
        </div>

        {atLimit && (
          <p className="text-[1.2rem] text-gray-500 mt-4">
            You&apos;ve added the maximum of {MAX_IMAGES} photos. Remove one to
            add another.
          </p>
        )}

        <div className="flex items-center w-full justify-between p-0">
          <div className="text-start mt-5">
            <Button
              isDisabled={busy}
              onPress={handleBack}
              className="auth-btn"
            >
              Back
            </Button>
          </div>
          <div className="flex mt-5 items-center">
            <div className="text-start pl-[1rem]">
              <Button
                isDisabled={busy || images.length === 0}
                onPress={handleNext}
                className="danger-btn"
              >
                Next
              </Button>
            </div>
          </div>
        </div>
      </div>

      {editCropIndex !== null && images[editCropIndex] && (
        <CropModal
          src={images[editCropIndex].url}
          crossOrigin
          busy={cropBusy}
          title="Crop photo"
          onConfirm={handleEditCropConfirm}
          onCancel={handleEditCropCancel}
        />
      )}
    </div>
  );
};

export default FirstStep;
